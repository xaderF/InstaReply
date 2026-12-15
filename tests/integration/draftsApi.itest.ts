import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { ContactSegment, DraftSource, DraftStatus, MessageDirection } from "@prisma/client";
import Fastify, { FastifyInstance } from "fastify";
import { registerHttp } from "../../apps/server/src/http/setup";
import { registerDraftRoutes } from "../../apps/server/src/routes/drafts";
import { IgService } from "../../apps/server/src/services/ig";
import { createTestEnv } from "../helpers/env";
import { createTestPrisma, resetDatabase } from "./db";
import { StaticRulesService } from "../../apps/server/src/services/rules";

const prisma = createTestPrisma();
let app: FastifyInstance;
let sent: Array<{ to: string; text: string }>;

beforeEach(async () => {
  await resetDatabase(prisma);
  sent = [];
  const ig: IgService = {
    async sendMessage(to, text) {
      sent.push({ to, text });
      return { messageId: `out_${sent.length}`, latencyMs: 3 };
    }
  };
  app = Fastify();
  registerHttp(app);
  registerDraftRoutes(app, {
    prisma,
    ig,
    env: createTestEnv(),
    logger: app.log,
    rules: new StaticRulesService([]),
    llm: {
      generateDraft: async () => ({
        intent: "general_question",
        confidence: 0.8,
        reply: "A fresh reply",
        needs_human_approval: false
      })
    }
  });
  await app.ready();
});
afterEach(() => app.close());
after(() => prisma.$disconnect());

let counter = 0;
async function createDraft(
  opts: { status?: DraftStatus; receivedAt?: Date; createdAt?: Date; sender?: string } = {}
) {
  counter += 1;
  const thread = await prisma.thread.create({ data: { igThreadId: `t_${counter}` } });
  const message = await prisma.message.create({
    data: {
      igMessageId: `in_${counter}`,
      threadId: thread.id,
      senderIgId: opts.sender ?? "customer_1",
      direction: MessageDirection.IN,
      text: `Question ${counter}`,
      receivedAt: opts.receivedAt ?? new Date()
    }
  });
  return prisma.replyDraft.create({
    data: {
      messageId: message.id,
      threadId: thread.id,
      text: `Draft ${counter}`,
      source: DraftSource.RULE,
      intent: "pricing",
      confidence: 0.9,
      status: opts.status ?? DraftStatus.PENDING,
      holdReason: "POLICY_NO_AUTOSEND",
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {})
    }
  });
}

test("GET /api/drafts returns views with customer segment and reply deadline", async () => {
  await prisma.contact.create({ data: { senderIgId: "vip_1", segment: ContactSegment.VIP } });
  const receivedAt = new Date(Date.now() - 60 * 60 * 1000);
  const draft = await createDraft({ sender: "vip_1", receivedAt });

  const response = await app.inject({ url: "/api/drafts?status=PENDING" });
  assert.equal(response.statusCode, 200);
  const { items, nextCursor } = response.json();
  assert.equal(nextCursor, null);
  assert.equal(items.length, 1);
  assert.equal(items[0].id, draft.id);
  assert.deepEqual(items[0].customer, {
    igId: "vip_1",
    segment: "VIP",
    username: null,
    profilePicUrl: null
  });
  assert.equal(items[0].holdReason, "POLICY_NO_AUTOSEND");
  assert.equal(
    items[0].expiresAt,
    new Date(receivedAt.getTime() + 24 * 60 * 60 * 1000).toISOString()
  );
});

test("cursor pagination has no gaps or repeats, even when drafts share a timestamp", async () => {
  const sameMoment = new Date("2026-06-01T12:00:00Z");
  const ids = new Set<string>();
  for (let i = 0; i < 5; i += 1) {
    ids.add((await createDraft({ createdAt: sameMoment })).id);
  }
  ids.add((await createDraft({ createdAt: new Date("2026-06-01T11:00:00Z") })).id);

  const seen: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const query: string = cursor ? `&cursor=${cursor}` : "";
    const page = (await app.inject({ url: `/api/drafts?limit=2${query}` })).json();
    seen.push(...page.items.map((item: { id: string }) => item.id));
    cursor = page.nextCursor;
    pages += 1;
  } while (cursor && pages < 10);

  assert.equal(pages, 3);
  assert.equal(seen.length, 6);
  assert.deepEqual(new Set(seen), ids);

  const bad = await app.inject({ url: "/api/drafts?cursor=not-a-cursor" });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().error.code, "validation_failed");
});

test("drafts past the 24-hour window are expired before reading; counts reflect it", async () => {
  await createDraft();
  await createDraft({ status: DraftStatus.FAILED });
  const old = await createDraft({ receivedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) });

  const counts = await app.inject({ url: "/api/drafts/counts" });
  assert.deepEqual(counts.json(), { pending: 1, failed: 1 });

  const expired = (await app.inject({ url: "/api/drafts?status=EXPIRED" })).json();
  assert.deepEqual(
    expired.items.map((item: { id: string }) => item.id),
    [old.id]
  );
});

test("approve sends the edited text once; a second approve is a 409", async () => {
  const draft = await createDraft();

  const approved = await app.inject({
    method: "POST",
    url: `/api/drafts/${draft.id}/approve`,
    payload: { text: "Edited reply" }
  });
  assert.equal(approved.statusCode, 200);
  assert.equal(approved.json().status, "SENT");
  assert.equal(approved.json().finalText, "Edited reply");
  assert.deepEqual(sent, [{ to: "customer_1", text: "Edited reply" }]);

  const again = await app.inject({ method: "POST", url: `/api/drafts/${draft.id}/approve` });
  assert.equal(again.statusCode, 409);
  assert.equal(again.json().error.code, "conflict");
  assert.equal(sent.length, 1);
});

test("approve validates input and reports missing or expired drafts", async () => {
  const draft = await createDraft();
  const tooLong = await app.inject({
    method: "POST",
    url: `/api/drafts/${draft.id}/approve`,
    payload: { text: "x".repeat(1001) }
  });
  assert.equal(tooLong.statusCode, 400);

  const missing = await app.inject({ method: "POST", url: "/api/drafts/nope/approve" });
  assert.equal(missing.statusCode, 404);

  const stale = await createDraft({ receivedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) });
  const expired = await app.inject({ method: "POST", url: `/api/drafts/${stale.id}/approve` });
  assert.equal(expired.statusCode, 422);
  assert.equal(expired.json().error.code, "window_closed");
  assert.equal(sent.length, 0);
});

test("reject records the reason and can't be repeated or followed by a send", async () => {
  const draft = await createDraft();

  const rejected = await app.inject({
    method: "POST",
    url: `/api/drafts/${draft.id}/reject`,
    payload: { reason: "Answered on the phone" }
  });
  assert.equal(rejected.statusCode, 200);
  assert.equal(rejected.json().status, "REJECTED");
  assert.equal(rejected.json().rejectReason, "Answered on the phone");

  const twice = await app.inject({ method: "POST", url: `/api/drafts/${draft.id}/reject` });
  assert.equal(twice.statusCode, 409);
  const send = await app.inject({ method: "POST", url: `/api/drafts/${draft.id}/approve` });
  assert.equal(send.statusCode, 409);
  assert.equal(sent.length, 0);
});

test("regenerate replaces the text, and resets a failed draft to pending", async () => {
  const draft = await createDraft({ status: DraftStatus.FAILED });

  const response = await app.inject({ method: "POST", url: `/api/drafts/${draft.id}/regenerate` });
  assert.equal(response.statusCode, 200);
  const view = response.json();
  assert.equal(view.text, "A fresh reply");
  assert.equal(view.source, "LLM");
  assert.equal(view.status, "PENDING");

  await prisma.replyDraft.update({ where: { id: draft.id }, data: { status: DraftStatus.SENT } });
  const afterSend = await app.inject({
    method: "POST",
    url: `/api/drafts/${draft.id}/regenerate`
  });
  assert.equal(afterSend.statusCode, 409);
});

test("thread messages come back oldest first, limited to the newest N", async () => {
  const draft = await createDraft();
  for (let i = 1; i <= 3; i += 1) {
    await prisma.message.create({
      data: {
        igMessageId: `extra_${i}`,
        threadId: draft.threadId,
        senderIgId: i % 2 ? "business" : "customer_1",
        direction: i % 2 ? MessageDirection.OUT : MessageDirection.IN,
        text: `Follow-up ${i}`,
        receivedAt: new Date(Date.now() + i * 1000)
      }
    });
  }

  const response = await app.inject({ url: `/api/threads/${draft.threadId}/messages?limit=3` });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(
    response.json().items.map((m: { text: string }) => m.text),
    ["Follow-up 1", "Follow-up 2", "Follow-up 3"]
  );

  const missing = await app.inject({ url: "/api/threads/nope/messages" });
  assert.equal(missing.statusCode, 404);
});

test("GET /api/drafts?threadId= returns only that conversation's drafts", async () => {
  const a = await createDraft();
  await createDraft();

  const response = await app.inject({ method: "GET", url: `/api/drafts?threadId=${a.threadId}` });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(
    response.json().items.map((d: { id: string }) => d.id),
    [a.id]
  );
});
