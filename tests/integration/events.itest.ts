import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import formbody from "@fastify/formbody";
import Fastify, { FastifyInstance } from "fastify";
import { registerHttp } from "../../apps/server/src/http/setup";
import { registerAuth, SESSION_COOKIE } from "../../apps/server/src/plugins/auth";
import { registerDraftRoutes } from "../../apps/server/src/routes/drafts";
import { registerEventRoutes } from "../../apps/server/src/routes/events";
import { createWebhookWorker } from "../../apps/server/src/routes/webhook";
import { events } from "../../apps/server/src/services/events";
import { DbRulesService } from "../../apps/server/src/services/rules";
import { createTestEnv } from "../helpers/env";
import { createTestPrisma, resetDatabase, seedDefaultRules } from "./db";

const prisma = createTestPrisma();
const env = createTestEnv();
let app: FastifyInstance;
let baseUrl: string;

const deps = () => ({
  prisma,
  env,
  logger: app.log,
  rules: new DbRulesService(prisma),
  ig: { sendMessage: async () => ({ messageId: `out_${Date.now()}`, latencyMs: 1 }) },
  llm: {
    generateDraft: async () => ({
      intent: "general_question" as const,
      confidence: 0.9,
      reply: "Hi!",
      needs_human_approval: false
    })
  }
});

beforeEach(async () => {
  await resetDatabase(prisma);
  await seedDefaultRules(prisma);
  app = Fastify();
  registerHttp(app);
  await app.register(formbody);
  await registerAuth(app, { env });
  registerEventRoutes(app, { pingMs: 50 });
  registerDraftRoutes(app, deps());
  baseUrl = await app.listen({ port: 0, host: "127.0.0.1" });
});
afterEach(() => app.close());
after(() => prisma.$disconnect());

async function sessionCookie(): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/login",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    payload: new URLSearchParams({ password: env.adminPassword }).toString()
  });
  const cookie = response.cookies.find((c) => c.name === SESSION_COOKIE);
  assert.ok(cookie);
  return `${SESSION_COOKIE}=${cookie.value}`;
}

/** Opens the stream and collects parsed events (and ping comments) as they arrive. */
async function openStream(cookie: string) {
  const controller = new AbortController();
  const response = await fetch(`${baseUrl}/api/events`, {
    headers: { cookie },
    signal: controller.signal
  });
  const received: Array<{ event: string; data: unknown }> = [];
  let pings = 0;
  let buffer = "";
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();

  const pump = (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let end: number;
        while ((end = buffer.indexOf("\n\n")) !== -1) {
          const chunk = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (chunk.startsWith(": ping")) pings += 1;
          const event = /^event: (.+)$/m.exec(chunk)?.[1];
          const data = /^data: (.+)$/m.exec(chunk)?.[1];
          if (event && data) received.push({ event, data: JSON.parse(data) });
        }
      }
    } catch {
      // aborted
    }
  })();

  const waitFor = async (predicate: () => boolean, what: string) => {
    const deadline = Date.now() + 3000;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };

  return {
    response,
    received,
    pings: () => pings,
    waitFor,
    close: async () => {
      controller.abort();
      await pump;
    }
  };
}

test("/api/events needs a session", async () => {
  const response = await fetch(`${baseUrl}/api/events`);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, "unauthorized");
});

test("a new message and a rejection arrive as live events", async () => {
  const stream = await openStream(await sessionCookie());
  assert.equal(stream.response.headers.get("content-type"), "text/event-stream; charset=utf-8");
  await stream.waitFor(() => stream.received.some((e) => e.event === "ready"), "ready");

  // VIP: the draft is held, so it can be rejected afterwards.
  await prisma.contact.create({ data: { senderIgId: "vip_1", segment: "VIP" } });
  await createWebhookWorker(deps())({
    messageId: "mid_live",
    senderId: "vip_1",
    text: "hello there",
    timestamp: Date.now(),
    threadId: "t_live",
    isEcho: false,
    isFromSelfOrSystem: false,
    rawPayload: {}
  });

  await stream.waitFor(
    () => stream.received.some((e) => e.event === "draft.created"),
    "draft.created"
  );
  const created = stream.received.find((e) => e.event === "draft.created")!.data as {
    draftId: string;
    status: string;
  };
  assert.equal(created.status, "PENDING");
  assert.ok(stream.received.some((e) => e.event === "message.received"));

  // The draft exists by the time the event arrives: emitted only after the write.
  assert.ok(await prisma.replyDraft.findUnique({ where: { id: created.draftId } }));

  await app.inject({
    method: "POST",
    url: `/api/drafts/${created.draftId}/reject`,
    headers: { cookie: await sessionCookie() }
  });
  await stream.waitFor(
    () => stream.received.some((e) => e.event === "draft.updated"),
    "draft.updated"
  );
  assert.deepEqual(stream.received.find((e) => e.event === "draft.updated")!.data, {
    draftId: created.draftId,
    status: "REJECTED"
  });

  await stream.waitFor(() => stream.pings() > 0, "a keep-alive ping");
  await stream.close();
});

test("closing the stream unsubscribes, and app.close() ends open streams", async () => {
  const before = events.listenerCount();
  const first = await openStream(await sessionCookie());
  await first.waitFor(() => events.listenerCount() === before + 1, "subscription");
  await first.close();
  await first.waitFor(() => events.listenerCount() === before, "unsubscribe");

  const second = await openStream(await sessionCookie());
  await second.waitFor(() => events.listenerCount() === before + 1, "subscription");
  const started = Date.now();
  await app.close(); // would hang without the preClose hook
  assert.ok(Date.now() - started < 2000);
  await second.close();
});
