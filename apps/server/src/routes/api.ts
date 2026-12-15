import { PrismaClient } from "@prisma/client";
import { FastifyBaseLogger, FastifyInstance } from "fastify";
import { ZodTypeProvider } from "fastify-type-provider-zod";
import { Env } from "../config/env";
import {
  connectionResponseSchema,
  consoleStateSchema,
  contactResponseSchema,
  contactSegmentBodySchema,
  manualConnectionBodySchema,
  policyBodySchema,
  policyResponseSchema,
  sendBodySchema,
  sendResponseSchema
} from "../http/schemas";
import {
  disconnectInstagramConnection,
  toConnectionView,
  upsertConnectedInstagramConnection
} from "../services/connection";
import { loadConsoleState } from "../services/consoleState";
import { IgService } from "../services/ig";
import { isOauthConfigured } from "../services/metaOauth";
import { draftForManualReply, sendDraft } from "../services/replySender";
import { ForbiddenError } from "../http/errors";
import { simulatorEnabled } from "./demo";

const DEMO_LOCKED = "Connecting an account is turned off in the demo.";

type ApiRouteDeps = {
  prisma: PrismaClient;
  ig: IgService;
  env: Env;
  logger: FastifyBaseLogger;
};

/**
 * JSON API used by the console at /app. All routes require a session (see plugins/auth).
 * Bodies are validated and responses filtered by the schemas in http/schemas.ts; errors are
 * thrown as AppErrors and shaped by http/errorHandler.ts.
 */
export function registerApiRoutes(fastify: FastifyInstance, deps: ApiRouteDeps): void {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/app/state",
    {
      schema: {
        tags: ["console"],
        summary: "Everything the console shows on load",
        response: { 200: consoleStateSchema }
      }
    },
    async () => {
      const state = await loadConsoleState(deps.prisma);
      return {
        ...state,
        oauth: {
          ready: isOauthConfigured(deps.env) && !deps.env.demoMode,
          startUrl: "/oauth/meta/start",
          configuredRedirect: deps.env.metaAppRedirectUri.trim() || null
        },
        demo: {
          enabled: deps.env.demoMode,
          simulator: simulatorEnabled(deps.env),
          resetHours: deps.env.demoMode ? deps.env.demoResetHours : 0
        }
      };
    }
  );

  app.post(
    "/api/app/connection/manual",
    {
      schema: {
        tags: ["console"],
        summary: "Connect an Instagram account with a pasted token",
        body: manualConnectionBodySchema,
        response: { 200: connectionResponseSchema }
      }
    },
    async (request) => {
      if (deps.env.demoMode) throw new ForbiddenError(DEMO_LOCKED);
      const { accessToken, igBusinessAccountId, pageId, pageName } = request.body;
      const connection = await upsertConnectedInstagramConnection(
        deps.prisma,
        deps.env.tokenEncryptionKey,
        {
          accessToken,
          igBusinessAccountId,
          pageId: pageId || null,
          pageName: pageName || null,
          scope: "manual",
          tokenType: "manual"
        }
      );

      return { ok: true as const, connection: toConnectionView(connection) };
    }
  );

  app.post(
    "/api/app/connection/disconnect",
    {
      schema: {
        tags: ["console"],
        summary: "Disconnect the Instagram account",
        response: { 200: connectionResponseSchema }
      }
    },
    async () => {
      if (deps.env.demoMode) throw new ForbiddenError(DEMO_LOCKED);
      const connection = await disconnectInstagramConnection(deps.prisma);
      return { ok: true as const, connection: toConnectionView(connection) };
    }
  );

  app.post(
    "/api/app/contact-segment",
    {
      schema: {
        tags: ["console"],
        summary: "Set a contact's segment",
        body: contactSegmentBodySchema,
        response: { 200: contactResponseSchema }
      }
    },
    async (request) => {
      const { senderIgId, segment } = request.body;
      const contact = await deps.prisma.contact.upsert({
        where: { senderIgId },
        update: { segment },
        create: { senderIgId, segment }
      });

      return { ok: true as const, contact };
    }
  );

  app.post(
    "/api/app/policy",
    {
      schema: {
        tags: ["console"],
        summary: "Update a segment's reply policy",
        body: policyBodySchema,
        response: { 200: policyResponseSchema }
      }
    },
    async (request) => {
      const { segment, autoSend, requireHumanApproval, template } = request.body;
      const data = { autoSend, requireHumanApproval, template };
      const policy = await deps.prisma.replyPolicy.upsert({
        where: { segment },
        update: data,
        create: { segment, ...data }
      });

      return { ok: true as const, policy };
    }
  );

  app.post(
    "/api/app/send",
    {
      schema: {
        tags: ["console"],
        summary: "Reply to a message manually",
        body: sendBodySchema,
        response: { 200: sendResponseSchema }
      }
    },
    async (request) => {
      const { messageId, reply: text } = request.body;
      const draft = await draftForManualReply(deps.prisma, messageId, text);
      const result = await sendDraft(deps, draft.id, { mode: "manual", text });
      return {
        ok: true as const,
        draftId: result.draft.id,
        outboundMessageId: result.outboundMessageId
      };
    }
  );
}
