import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import { DraftStatus, MessageDirection } from "@prisma/client";
import { createTestPrisma, resetDatabase } from "./db";

const prisma = createTestPrisma();

beforeEach(() => resetDatabase(prisma));
after(() => prisma.$disconnect());

/** The INSERT from migration 2_reply_drafts, so the test runs the exact SQL that ships. */
function backfillSql(): string {
  const file = path.resolve(__dirname, "../../prisma/migrations/2_reply_drafts/migration.sql");
  const sql = readFileSync(file, "utf8");
  const start = sql.indexOf('INSERT INTO "ReplyDraft"');
  assert.ok(start >= 0, "backfill INSERT not found in the migration");
  return sql.slice(start, sql.indexOf(";", start) + 1);
}

test("backfill turns suggested replies into SENT or EXPIRED drafts", async () => {
  const thread = await prisma.thread.create({ data: { igThreadId: "t1" } });
  const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 12, minutes));
  const message = (id: string, direction: MessageDirection, minutes: number, suggestion?: string) =>
    prisma.message.create({
      data: {
        id,
        igMessageId: `ig_${id}`,
        threadId: thread.id,
        senderIgId: direction === MessageDirection.IN ? "customer" : "business",
        direction,
        text: id,
        receivedAt: at(minutes),
        intent: suggestion ? "pricing" : null,
        confidence: suggestion ? 0.9 : null,
        suggestedReply: suggestion ?? null
      }
    });

  await message("answered", MessageDirection.IN, 0, "Here's our pricing");
  await message("reply_1", MessageDirection.OUT, 1);
  await message("reply_2", MessageDirection.OUT, 2);
  await message("no_suggestion", MessageDirection.IN, 3);
  await message("unanswered", MessageDirection.IN, 4, "Let me check");

  await prisma.$executeRawUnsafe(backfillSql());

  const drafts = await prisma.replyDraft.findMany({ orderBy: { createdAt: "asc" } });
  assert.equal(drafts.length, 2, "only inbound messages with a suggestion get a draft");

  const [answered, unanswered] = drafts;
  assert.equal(answered.messageId, "answered");
  assert.equal(answered.status, DraftStatus.SENT);
  assert.equal(answered.sentMessageId, "reply_1", "linked to the first reply after it");
  assert.equal(answered.text, "Here's our pricing");
  assert.equal(answered.intent, "pricing");

  assert.equal(unanswered.messageId, "unanswered");
  assert.equal(
    unanswered.status,
    DraftStatus.EXPIRED,
    "old unanswered drafts never become PENDING"
  );
  assert.equal(unanswered.sentMessageId, null);
});

test("demo seed creates pending, failed and auto-sent drafts", async () => {
  const { seedDemoData } = await import("../../scripts/seed");
  await seedDemoData(prisma);

  // The hand-written conversations (the generated history for Analytics is tested in seed.itest).
  const handWritten = { thread: { igThreadId: { startsWith: "demo_thread_" } } };
  const counts = await prisma.replyDraft.groupBy({
    by: ["status"],
    where: handWritten,
    _count: true
  });
  const byStatus = Object.fromEntries(counts.map((c) => [c.status, c._count]));
  assert.deepEqual(byStatus, { PENDING: 3, FAILED: 1, AUTO_SENT: 3 });

  const autoSent = await prisma.replyDraft.findMany({
    where: { status: DraftStatus.AUTO_SENT }
  });
  assert.ok(
    autoSent.every((d) => d.sentMessageId),
    "auto-sent drafts point at their reply"
  );
});
