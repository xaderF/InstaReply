import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { DraftStatus, MessageDirection } from "@prisma/client";
import Fastify, { FastifyInstance } from "fastify";
import rawBody from "fastify-raw-body";
import { Env } from "../../apps/server/src/config/env";
import { clearDemoData, seedDemoData } from "../../apps/server/src/demo/demoData";
import { registerHttp } from "../../apps/server/src/http/setup";
import { InMemoryQueue } from "../../apps/server/src/queue/inMemoryQueue";
import { registerDemoRoutes, SIMULATE_LIMIT } from "../../apps/server/src/routes/demo";
import { createWebhookWorker, registerWebhookRoutes } from "../../apps/server/src/routes/webhook";
import { DemoIgService } from "../../apps/server/src/services/ig";
import { DbRulesService } from "../../apps/server/src/services/rules";
import { ParsedWebhookJob } from "../../apps/server/src/types/meta";
import { createTestEnv } from "../helpers/env";
import { createTestPrisma, resetDatabase, seedDefaultRules } from "./db";

const prisma = createTestPrisma();
const silentLogger = { info() {}, warn() {}, error() {} } as never;
let app: FastifyInstance;

async function buildApp(env: Env = createTestEnv({ demoMode: true })) {
  const server = Fastify();
  await server.register(rawBody, { field: "rawBody", global: false, encoding: "utf8" });
  registerHttp(server);
  const queue = new InMemoryQueue<ParsedWebhookJob>();
  queue.start(
    createWebhookWorker({
      env,
      logger: silentLogger,
      prisma,
      rules: new DbRulesService(prisma),
      llm: {
        generateDraft: async () => ({
          intent: "general_question",
          confidence: 0.9,
          reply: "AI reply",
          needs_human_approval: false
        })
      },
      ig: new DemoIgService()
    })
  );
  registerWebhookRoutes(server, { env, logger: silentLogger, queue });
  registerDemoRoutes(server, { prisma, env });
  await server.ready();
  return server;
}

beforeEach(async () => {
  await resetDatabase(prisma);
  await seedDefaultRules(prisma);
  app = await buildApp();
});
afterEach(() => app.close());
after(() => prisma.$disconnect());

/** The worker runs in the background after the webhook answers; wait for its draft. */
async function waitForDraft(igMessageId: string) {
  for (let i = 0; i < 100; i += 1) {
    const draft = await prisma.replyDraft.findFirst({
      where: { message: { igMessageId } },
      include: { message: true }
    });
    if (draft && draft.status !== DraftStatus.SENDING) return draft;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`No draft for ${igMessageId}`);
}

function simulate(body: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/demo/simulate", payload: body });
}

test("a simulated DM from a new customer goes through the real pipeline and is answered", async () => {
  const response = await simulate({ username: "Test.Buyer", text: "How much is the tote?" });
  assert.equal(response.statusCode, 200);
  const { messageId, senderIgId } = response.json();
  assert.equal(senderIgId, "demo_sim_test.buyer");

  const draft = await waitForDraft(messageId);
  // Stranger + a confident pricing rule: sent automatically, through the stubbed Instagram.
  assert.equal(draft.status, DraftStatus.AUTO_SENT);
  assert.equal(draft.intent, "pricing");
  const reply = await prisma.message.findUniqueOrThrow({ where: { id: draft.sentMessageId! } });
  assert.equal(reply.direction, MessageDirection.OUT);
  assert.match(reply.igMessageId, /^demo_out_/);

  const contact = await prisma.contact.findUniqueOrThrow({ where: { senderIgId } });
  assert.equal(contact.username, "test.buyer");
  assert.ok(contact.profileFetchedAt, "no profile lookup for made-up customers");
});

test("simulating as an existing contact continues their conversation", async () => {
  await seedDemoData(prisma);
  const maya = await prisma.contact.findUniqueOrThrow({ where: { senderIgId: "demo_maya" } });
  const before = await prisma.message.findFirstOrThrow({
    where: { senderIgId: maya.senderIgId, direction: MessageDirection.IN }
  });

  const response = await simulate({ senderIgId: maya.senderIgId, text: "Is it waterproof?" });
  assert.equal(response.statusCode, 200);
  const draft = await waitForDraft(response.json().messageId);
  assert.equal(draft.message.threadId, before.threadId);
});

test("simulated rows are demo rows: the demo reset removes them", async () => {
  const response = await simulate({ username: "temp", text: "How much?" });
  await waitForDraft(response.json().messageId);

  await clearDemoData(prisma);
  assert.equal(await prisma.message.count(), 0);
  assert.equal(await prisma.replyDraft.count(), 0);
  assert.equal(await prisma.contact.count(), 0);
});

test("bad input is rejected: both or neither sender, odd usernames, unknown contacts", async () => {
  for (const body of [
    { text: "hi" },
    { text: "hi", username: "a", senderIgId: "b" },
    { text: "hi", username: "has spaces" },
    { text: "", username: "ok" }
  ]) {
    assert.equal((await simulate(body)).statusCode, 400, JSON.stringify(body));
  }
  assert.equal((await simulate({ text: "hi", senderIgId: "nobody" })).statusCode, 404);
});

test("simulating is rate limited per visitor", async () => {
  for (let i = 0; i < SIMULATE_LIMIT; i += 1) {
    const response = await simulate({ username: `burst${i}`, text: "Hello" });
    assert.equal(response.statusCode, 200);
  }
  const blocked = await simulate({ username: "one_more", text: "Hello" });
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.json().error.code, "rate_limited");
  // Let the queued messages finish before the database is reset.
  await new Promise((resolve) => setTimeout(resolve, 500));
});

test("production servers that aren't demos don't offer the simulator", async () => {
  await app.close();
  app = await buildApp(createTestEnv({ isProduction: true, demoMode: false }));
  const response = await simulate({ username: "x", text: "hi" });
  assert.equal(response.statusCode, 404);
});
