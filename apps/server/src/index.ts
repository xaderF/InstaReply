import Fastify from "fastify";
import formbody from "@fastify/formbody";
import rawBody from "fastify-raw-body";
import { loadEnv } from "./config/env";
import { prisma } from "./db/prisma";
import { registerApiDocs } from "./http/docs";
import { registerHttp } from "./http/setup";
import { registerAuth } from "./plugins/auth";
import { registerSecurityHeaders } from "./plugins/securityHeaders";
import { InMemoryQueue } from "./queue/inMemoryQueue";
import { registerAnalyticsRoutes } from "./routes/analytics";
import { registerApiRoutes } from "./routes/api";
import { registerConsoleRoutes } from "./routes/console";
import { registerConversationRoutes } from "./routes/conversations";
import { registerDemoRoutes } from "./routes/demo";
import { startDemoResets } from "./demo/reset";
import { registerDraftRoutes } from "./routes/drafts";
import { registerEventRoutes } from "./routes/events";
import { registerKnowledgeRoutes } from "./routes/knowledge";
import { registerOauthRoutes } from "./routes/oauth";
import { registerRuleRoutes } from "./routes/rules";
import { createWebhookWorker, registerWebhookRoutes } from "./routes/webhook";
import { AnalyticsService } from "./services/analytics";
import { encryptLegacyTokens, getConnectedCredentials } from "./services/connection";
import { DemoIgService, IgService, InstagramGraphService } from "./services/ig";
import { recoverStuckSends } from "./services/replySender";
import { KnowledgeService } from "./services/knowledge";
import { createLlmService } from "./services/llm";
import { DbRulesService } from "./services/rules";
import { ParsedWebhookJob } from "./types/meta";

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const app = Fastify({ logger: true });

  await app.register(formbody);
  await app.register(rawBody, {
    field: "rawBody",
    global: false,
    encoding: "utf8",
    runFirst: true
  });

  registerHttp(app);
  await registerApiDocs(app);
  registerSecurityHeaders(app, { hsts: env.isProduction });

  // Registered before any route: every route needs a session unless it is listed as public.
  await registerAuth(app, { env });

  const migrated = await encryptLegacyTokens(prisma, env.tokenEncryptionKey);
  if (migrated > 0) {
    app.log.info({ migrated }, "Encrypted previously stored plaintext access tokens");
  }

  const recovered = await recoverStuckSends(prisma);
  if (recovered > 0) {
    app.log.warn({ recovered }, "Marked replies stuck mid-send as FAILED; check them in the inbox");
  }

  const queue = new InMemoryQueue<ParsedWebhookJob>({
    concurrency: 1,
    onError: (error, job) => {
      app.log.error({ error, job }, "Queue job failed");
    }
  });

  // Every AI call is recorded for the analytics page. Best-effort: a failed insert is logged,
  // never allowed to affect the reply.
  const llm = createLlmService(env, app.log, (call) => {
    prisma.llmCall.create({ data: call }).catch((error: unknown) => {
      app.log.warn({ error }, "Couldn't record LLM call");
    });
  });
  const rules = new DbRulesService(prisma);
  const knowledge = new KnowledgeService(prisma);
  const analytics = new AnalyticsService(prisma, env.llmPrices);
  const ig: IgService = env.demoMode
    ? new DemoIgService()
    : new InstagramGraphService({
        accessToken: env.metaAccessToken,
        businessAccountId: env.metaIgBusinessAccountId,
        logger: app.log,
        resolveCredentials: async () => {
          const connected = await getConnectedCredentials(prisma, env.tokenEncryptionKey);
          return (
            connected ?? {
              accessToken: env.metaAccessToken,
              businessAccountId: env.metaIgBusinessAccountId
            }
          );
        }
      });

  queue.start(
    createWebhookWorker({
      env,
      logger: app.log,
      prisma,
      llm,
      rules,
      knowledge,
      ig
    })
  );

  // Reports 503 when the database is unreachable, so a load balancer or uptime check notices.
  app.get("/health", async (_request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return { ok: true, database: "up" };
    } catch (error) {
      app.log.error({ error }, "Health check: database unreachable");
      return reply.code(503).send({ ok: false, database: "down" });
    }
  });
  app.get("/", async (_request, reply) => reply.redirect("/app"));

  registerWebhookRoutes(app, { env, logger: app.log, queue });
  await registerConsoleRoutes(app, { cacheIndex: env.isProduction });
  registerApiRoutes(app, { prisma, ig, env, logger: app.log });
  registerDraftRoutes(app, { prisma, ig, env, logger: app.log, rules, llm, knowledge });
  registerConversationRoutes(app, { prisma, ig, env, logger: app.log });
  registerKnowledgeRoutes(app, { prisma, knowledge });
  registerRuleRoutes(app, { prisma, rules });
  registerAnalyticsRoutes(app, { analytics });
  registerEventRoutes(app);
  registerDemoRoutes(app, { prisma, env });
  registerOauthRoutes(app, { prisma, env, logger: app.log });

  if (env.demoMode) {
    app.log.warn("DEMO_MODE is on: replies are simulated and account settings are locked");
    const stopResets = await startDemoResets(prisma, app.log, env.demoResetHours);
    app.addHook("onClose", async () => stopResets());
  }

  app.addHook("onClose", async () => {
    await prisma.$disconnect();
  });

  // Finish in-flight requests and close the database pool on Ctrl+C or a platform stop.
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      app.log.info({ signal }, "Shutting down");
      app.close().then(
        () => process.exit(0),
        (error) => {
          app.log.error({ error }, "Error during shutdown");
          process.exit(1);
        }
      );
    });
  }

  await app.listen({ port: env.port, host: "0.0.0.0" });
}

bootstrap().catch((error) => {
  console.error(error);
  process.exit(1);
});
