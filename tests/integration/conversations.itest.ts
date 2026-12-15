import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { ContactSegment, DraftSource, DraftStatus, MessageDirection } from "@prisma/client";
import Fastify, { FastifyInstance } from "fastify";
import { registerHttp } from "../../apps/server/src/http/setup";
import { registerConversationRoutes } from "../../apps/server/src/routes/conversations";
import { loadConsoleStats } from "../../apps/server/src/services/consoleState";
import { IgService } from "../../apps/server/src/services/ig";
import { createTestEnv } from "../helpers/env";
import { createTestPrisma, resetDatabase } from "./db";

const prisma = createTestPrisma();
let app: FastifyInstance;
let sent: Array<{ to: string; text: string }>;
let failSends = false;

beforeEach(async () => {
  await resetDatabase(prisma);
  sent = [];
  failSends = false;
  const ig: IgService = {
    async sendMessage(to, text) {
      if (failSends) throw new Error("Meta is down");
      sent.push({ to, text });
      return { messageId: `out_${sent.length}_${Date.now()}`, latencyMs: 2 };
    }
  };
  app = Fastify();
  registerHttp(app);
  registerConversationRoutes(app, { prisma, ig, env: createTestEnv(), logger: app.log });
  await app.ready();
});
afterEach(() => app.close());
after(() => prisma.$disconnect());

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
let counter = 0;

async function message(
  threadId: string,
  sender: string,
  direction: MessageDirection,
  text: string,
  receivedAt: Date
) {
  counter += 1;
  return prisma.message.create({
    data: { igMessageId: `m_${counter}`, threadId, senderIgId: sender, direction, text, receivedAt }
  });
}

async function thread(name: string) {
  return prisma.thread.create({ data: { igThreadId: name } });
}

async function draft(
  threadId: string,
  messageId: string,
  status: DraftStatus,
  decidedAt: Date | null = null
) {
  return prisma.replyDraft.create({
    data: {
      messageId,
      threadId,
      text: "reply",
      source: DraftSource.RULE,
      intent: "pricing",
      confidence: 0.9,
      status,
      decidedAt
    }
  });
}

test("stats count every contact and customer, not a recent sample (B1, B4)", async () => {
  // 60 VIPs: more than the 50 contacts the old state endpoint loaded.
  await prisma.contact.createMany({
    data: Array.from({ length: 60 }, (_, i) => ({
      senderIgId: `vip_${i}`,
      segment: ContactSegment.VIP
    }))
  });
  const t = await thread("t_stats");
  // 520 messages from 3 people: more than the 500 messages the old endpoint sampled.
  for (let i = 0; i < 520; i += 1) {
    await message(t.id, `p_${i % 3}`, MessageDirection.IN, `hi ${i}`, minutesAgo(i));
  }
  await prisma.knowledgeEntry.create({ data: { title: "Hours", content: "9-5" } });

  const stats = await loadConsoleStats(prisma);
  assert.equal(stats.customers, 3);
  assert.equal(stats.messages, 520);
  assert.equal(stats.knowledgeEntries, 1);
  assert.deepEqual(stats.segmentCounts, { FRIEND: 0, KNOWN: 0, STRANGER: 0, VIP: 60 });
});

test("conversations show the right segment for contacts beyond the 50 most recent (B1)", async () => {
  await prisma.contact.create({
    data: { senderIgId: "old_vip", segment: ContactSegment.VIP, updatedAt: minutesAgo(10_000) }
  });
  await prisma.contact.createMany({
    data: Array.from({ length: 55 }, (_, i) => ({ senderIgId: `new_${i}` }))
  });
  const t = await thread("t_vip");
  await message(t.id, "old_vip", MessageDirection.IN, "Hello again", minutesAgo(1));

  const response = await app.inject({ method: "GET", url: "/api/conversations" });
  assert.equal(response.statusCode, 200);
  const [first] = response.json().items;
  assert.equal(first.customer.senderIgId, "old_vip");
  assert.equal(first.customer.segment, "VIP");
});

test("last auto-reply counts only automatic sends, not manual or app-typed messages (B3)", async () => {
  const t = await thread("t_auto");
  const q1 = await message(t.id, "cust", MessageDirection.IN, "Price?", minutesAgo(60));
  await message(t.id, "biz", MessageDirection.OUT, "It's $20", minutesAgo(59));
  await draft(t.id, q1.id, DraftStatus.AUTO_SENT, minutesAgo(59));
  const q2 = await message(t.id, "cust", MessageDirection.IN, "Thanks!", minutesAgo(30));
  await message(t.id, "biz", MessageDirection.OUT, "Typed by hand", minutesAgo(5));
  await draft(t.id, q2.id, DraftStatus.SENT, minutesAgo(5));

  const body = (await app.inject({ method: "GET", url: "/api/conversations" })).json();
  const [summary] = body.items;
  assert.equal(summary.inboundCount, 2);
  assert.equal(summary.lastMessage.text, "Typed by hand");
  assert.equal(summary.lastMessage.direction, "OUT");
  assert.ok(
    Math.abs(new Date(summary.lastAutoReplyAt).getTime() - minutesAgo(59).getTime()) < 5_000
  );
  assert.equal(summary.needsReview, 0);
});

test("conversations paginate newest first, count drafts needing review, and search", async () => {
  for (let i = 0; i < 5; i += 1) {
    const t = await thread(`t_page_${i}`);
    const m = await message(t.id, `person_${i}`, MessageDirection.IN, `msg ${i}`, minutesAgo(i));
    if (i === 0) await draft(t.id, m.id, DraftStatus.PENDING);
  }

  const first = (await app.inject({ method: "GET", url: "/api/conversations?limit=2" })).json();
  assert.deepEqual(
    first.items.map((c: { customer: { senderIgId: string } }) => c.customer.senderIgId),
    ["person_0", "person_1"]
  );
  assert.equal(first.items[0].needsReview, 1);
  assert.ok(first.nextCursor);

  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const url: string = `/api/conversations?limit=2${cursor ? `&cursor=${cursor}` : ""}`;
    const page = (await app.inject({ method: "GET", url })).json();
    for (const item of page.items) seen.add(item.threadId);
    cursor = page.nextCursor;
  } while (cursor);
  assert.equal(seen.size, 5);

  const search = (
    await app.inject({ method: "GET", url: "/api/conversations?search=SON_3" })
  ).json();
  assert.equal(search.items.length, 1);
  assert.equal(search.items[0].customer.senderIgId, "person_3");

  // LIKE wildcards in the search are treated literally.
  const wildcard = (
    await app.inject({ method: "GET", url: "/api/conversations?search=%25" })
  ).json();
  assert.equal(wildcard.items.length, 0);
});

test("GET /api/conversations/:id returns one summary, 404 for an unknown thread", async () => {
  const t = await thread("t_one");
  await message(t.id, "solo", MessageDirection.IN, "Hi", minutesAgo(1));

  const ok = await app.inject({ method: "GET", url: `/api/conversations/${t.id}` });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().customer.senderIgId, "solo");

  const missing = await app.inject({ method: "GET", url: "/api/conversations/nope" });
  assert.equal(missing.statusCode, 404);
});

test("contacts: every page reachable, total is exact, segment filter and search work (B2)", async () => {
  await prisma.contact.createMany({
    data: Array.from({ length: 75 }, (_, i) => ({
      senderIgId: `contact_${String(i).padStart(2, "0")}`,
      segment: i % 5 === 0 ? ContactSegment.VIP : ContactSegment.STRANGER
    }))
  });

  const first = (await app.inject({ method: "GET", url: "/api/contacts" })).json();
  assert.equal(first.total, 75);
  assert.equal(first.items.length, 50);
  const second = (
    await app.inject({ method: "GET", url: `/api/contacts?cursor=${first.nextCursor}` })
  ).json();
  assert.equal(second.items.length, 25);
  assert.equal(second.nextCursor, null);
  const ids = new Set([...first.items, ...second.items].map((c) => c.senderIgId));
  assert.equal(ids.size, 75);

  const vips = (await app.inject({ method: "GET", url: "/api/contacts?segment=VIP" })).json();
  assert.equal(vips.total, 15);

  // Search covers every contact, including ones not on the first page.
  const found = (await app.inject({ method: "GET", url: "/api/contacts?search=CONTACT_7" })).json();
  assert.equal(found.total, 5);
});

test("contacts link to their latest conversation", async () => {
  await prisma.contact.create({ data: { senderIgId: "linked" } });
  await prisma.contact.create({ data: { senderIgId: "silent" } });
  const older = await thread("t_old");
  const newer = await thread("t_new");
  await message(older.id, "linked", MessageDirection.IN, "first", minutesAgo(100));
  await message(newer.id, "linked", MessageDirection.IN, "second", minutesAgo(1));

  const body = (await app.inject({ method: "GET", url: "/api/contacts" })).json();
  const linked = body.items.find((c: { senderIgId: string }) => c.senderIgId === "linked");
  const silent = body.items.find((c: { senderIgId: string }) => c.senderIgId === "silent");
  assert.equal(linked.threadId, newer.id);
  assert.equal(silent.threadId, null);
  assert.equal(silent.lastMessageAt, null);
});

// ---- profiles and replies ----

test("conversations and contacts include the Instagram profile, and search by username", async () => {
  await prisma.contact.create({
    data: {
      senderIgId: "1784_maya",
      username: "maya.designs",
      name: "Maya Chen",
      profilePicUrl: "https://example.com/maya.jpg"
    }
  });
  const t = await thread("t_profile");
  await message(t.id, "1784_maya", MessageDirection.IN, "Hi", minutesAgo(1));

  const list = (await app.inject({ method: "GET", url: "/api/conversations" })).json();
  assert.deepEqual(list.items[0].customer, {
    senderIgId: "1784_maya",
    segment: "STRANGER",
    username: "maya.designs",
    name: "Maya Chen",
    profilePicUrl: "https://example.com/maya.jpg"
  });

  for (const term of ["@maya.d", "MAYA", "chen"]) {
    const url = `/api/conversations?search=${encodeURIComponent(term)}`;
    assert.equal((await app.inject({ method: "GET", url })).json().items.length, 1, term);
    const contacts = `/api/contacts?search=${encodeURIComponent(term)}`;
    assert.equal((await app.inject({ method: "GET", url: contacts })).json().total, 1, term);
  }
});

async function reply(threadId: string, text: string) {
  return app.inject({
    method: "POST",
    url: `/api/conversations/${threadId}/reply`,
    payload: { text }
  });
}

test("a reply in a conversation replaces the pending draft instead of sending twice", async () => {
  const t = await thread("t_reply_pending");
  const m = await message(t.id, "cust", MessageDirection.IN, "Price?", minutesAgo(5));
  const d = await draft(t.id, m.id, DraftStatus.PENDING);

  const response = await reply(t.id, "It's $20 today!");
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().draftId, d.id);
  assert.deepEqual(sent, [{ to: "cust", text: "It's $20 today!" }]);

  const updated = await prisma.replyDraft.findUniqueOrThrow({ where: { id: d.id } });
  assert.equal(updated.status, DraftStatus.SENT);
  assert.equal(updated.finalText, "It's $20 today!");
});

test("a reply to a message with no draft records a MANUAL draft", async () => {
  const t = await thread("t_reply_new");
  const m = await message(t.id, "cust", MessageDirection.IN, "Hello?", minutesAgo(5));

  const response = await reply(t.id, "Hi there");
  assert.equal(response.statusCode, 200);
  const created = await prisma.replyDraft.findUniqueOrThrow({ where: { messageId: m.id } });
  assert.equal(created.source, DraftSource.MANUAL);
  assert.equal(created.status, DraftStatus.SENT);
});

test("a reply after the question was answered goes out as a follow-up", async () => {
  const t = await thread("t_reply_follow");
  const m = await message(t.id, "cust", MessageDirection.IN, "Price?", minutesAgo(5));
  await draft(t.id, m.id, DraftStatus.AUTO_SENT, minutesAgo(4));

  const response = await reply(t.id, "PS: we also have it in blue");
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().draftId, null);
  assert.equal(sent.length, 1);

  const outbound = await prisma.message.findUniqueOrThrow({
    where: { id: response.json().outboundMessageId },
    include: { deliveryLogs: true }
  });
  assert.equal(outbound.direction, MessageDirection.OUT);
  assert.equal(outbound.threadId, t.id);
  assert.equal(outbound.deliveryLogs[0]?.status, "SENT_MANUAL");
});

test("replies are refused after the 24-hour window, for unknown threads, and when empty", async () => {
  const t = await thread("t_reply_late");
  await message(t.id, "cust", MessageDirection.IN, "Old question", minutesAgo(25 * 60));

  assert.equal((await reply(t.id, "Sorry for the wait")).statusCode, 422);
  assert.equal((await reply("missing", "Hi")).statusCode, 404);
  assert.equal((await reply(t.id, "   ")).statusCode, 400);
  assert.equal(sent.length, 0);
});

test("a failed follow-up is logged and reported as a 502", async () => {
  const t = await thread("t_reply_fail");
  const m = await message(t.id, "cust", MessageDirection.IN, "Price?", minutesAgo(5));
  await draft(t.id, m.id, DraftStatus.REJECTED, minutesAgo(4));
  failSends = true;

  const response = await reply(t.id, "Hello again");
  assert.equal(response.statusCode, 502);
  const logs = await prisma.deliveryLog.findMany({ where: { messageId: m.id } });
  assert.equal(logs[0]?.status, "ERROR_MANUAL");
});
