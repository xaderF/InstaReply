import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { DraftSource, DraftStatus, MessageDirection } from "@prisma/client";
import { ConflictError, UpstreamError, WindowClosedError } from "../../apps/server/src/http/errors";
import { IgService } from "../../apps/server/src/services/ig";
import {
  draftForManualReply,
  recoverStuckSends,
  ReplySenderDeps,
  sendDraft
} from "../../apps/server/src/services/replySender";
import { createTestEnv } from "../helpers/env";
import { createTestPrisma, resetDatabase } from "./db";

const prisma = createTestPrisma();
const silentLogger = { info() {}, warn() {}, error() {} } as unknown as ReplySenderDeps["logger"];

beforeEach(() => resetDatabase(prisma));
after(() => prisma.$disconnect());

type FakeIg = IgService & { sent: Array<{ to: string; text: string }>; fail: boolean };

function fakeIg(delayMs = 0): FakeIg {
  let counter = 0;
  const ig: FakeIg = {
    sent: [],
    fail: false,
    async sendMessage(to, text) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (ig.fail) throw new Error("Meta Graph API error: 500");
      ig.sent.push({ to, text });
      counter += 1;
      return { messageId: `mid_out_${counter}`, latencyMs: delayMs };
    }
  };
  return ig;
}

function deps(ig: IgService): ReplySenderDeps {
  return { prisma, ig, env: createTestEnv(), logger: silentLogger };
}

async function createPendingDraft(opts: { receivedAt?: Date; status?: DraftStatus } = {}) {
  const thread = await prisma.thread.create({ data: { igThreadId: `t_${Math.random()}` } });
  const message = await prisma.message.create({
    data: {
      igMessageId: `mid_in_${Math.random()}`,
      threadId: thread.id,
      senderIgId: "customer_1",
      direction: MessageDirection.IN,
      text: "How much is it?",
      receivedAt: opts.receivedAt ?? new Date()
    }
  });
  return prisma.replyDraft.create({
    data: {
      messageId: message.id,
      threadId: thread.id,
      text: "It's $20.",
      source: DraftSource.RULE,
      intent: "pricing",
      confidence: 0.95,
      status: opts.status ?? DraftStatus.PENDING
    }
  });
}

test("two simultaneous sends of the same draft: exactly one reaches Instagram", async () => {
  const draft = await createPendingDraft();
  const ig = fakeIg(25);

  const results = await Promise.allSettled([
    sendDraft(deps(ig), draft.id, { mode: "manual" }),
    sendDraft(deps(ig), draft.id, { mode: "manual" })
  ]);

  assert.equal(ig.sent.length, 1, "Instagram was called once");
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
  assert.ok(rejected.reason instanceof ConflictError);

  const stored = await prisma.replyDraft.findUniqueOrThrow({ where: { id: draft.id } });
  assert.equal(stored.status, DraftStatus.SENT);
  assert.equal(await prisma.message.count({ where: { direction: MessageDirection.OUT } }), 1);
});

test("a manual send with edited text sends the edit and records everything", async () => {
  const draft = await createPendingDraft();
  const ig = fakeIg();

  const result = await sendDraft(deps(ig), draft.id, { mode: "manual", text: "It's $18 today!" });

  assert.deepEqual(ig.sent, [{ to: "customer_1", text: "It's $18 today!" }]);
  assert.equal(result.draft.status, DraftStatus.SENT);
  assert.equal(result.draft.finalText, "It's $18 today!");
  assert.ok(result.draft.decidedAt);

  const outbound = await prisma.message.findUniqueOrThrow({
    where: { id: result.outboundMessageId }
  });
  assert.equal(outbound.direction, MessageDirection.OUT);
  assert.equal(outbound.text, "It's $18 today!");
  assert.equal(outbound.threadId, draft.threadId);
  assert.equal(result.draft.sentMessageId, outbound.id);

  const log = await prisma.deliveryLog.findFirstOrThrow({ where: { messageId: outbound.id } });
  assert.equal(log.status, "SENT_MANUAL");
});

test("unchanged text leaves finalText empty; auto mode marks AUTO_SENT", async () => {
  const draft = await createPendingDraft();
  const result = await sendDraft(deps(fakeIg()), draft.id, { mode: "auto", text: "It's $20." });

  assert.equal(result.draft.status, DraftStatus.AUTO_SENT);
  assert.equal(result.draft.finalText, null);
  const log = await prisma.deliveryLog.findFirstOrThrow({
    where: { messageId: result.outboundMessageId }
  });
  assert.equal(log.status, "SENT");
});

test("a failed send marks the draft FAILED, and it can be retried", async () => {
  const draft = await createPendingDraft();
  const ig = fakeIg();
  ig.fail = true;

  await assert.rejects(sendDraft(deps(ig), draft.id, { mode: "manual" }), UpstreamError);

  const failed = await prisma.replyDraft.findUniqueOrThrow({ where: { id: draft.id } });
  assert.equal(failed.status, DraftStatus.FAILED);
  const errorLog = await prisma.deliveryLog.findFirstOrThrow({
    where: { messageId: draft.messageId }
  });
  assert.equal(errorLog.status, "ERROR_MANUAL");
  assert.match(String(errorLog.error), /500/);

  ig.fail = false;
  const retried = await sendDraft(deps(ig), draft.id, { mode: "manual" });
  assert.equal(retried.draft.status, DraftStatus.SENT);
  assert.equal(ig.sent.length, 1);
});

test("manual sends after the 24-hour window are refused and the draft expires", async () => {
  const receivedAt = new Date("2026-01-01T10:00:00Z");
  const draft = await createPendingDraft({ receivedAt });
  const ig = fakeIg();

  await assert.rejects(
    sendDraft(deps(ig), draft.id, { mode: "manual", now: new Date("2026-01-02T10:00:01Z") }),
    WindowClosedError
  );

  assert.equal(ig.sent.length, 0);
  const stored = await prisma.replyDraft.findUniqueOrThrow({ where: { id: draft.id } });
  assert.equal(stored.status, DraftStatus.EXPIRED);
});

test("sending a draft that was already decided is a conflict", async () => {
  for (const status of [DraftStatus.SENT, DraftStatus.REJECTED, DraftStatus.SENDING]) {
    const draft = await createPendingDraft({ status });
    await assert.rejects(sendDraft(deps(fakeIg()), draft.id, { mode: "manual" }), ConflictError);
  }
});

test("an echo stored before the send is recorded doesn't break the send", async () => {
  const draft = await createPendingDraft();
  await prisma.message.create({
    data: {
      igMessageId: "mid_out_1",
      threadId: draft.threadId,
      senderIgId: "ig_biz_id",
      direction: MessageDirection.OUT,
      text: "It's $20."
    }
  });

  const result = await sendDraft(deps(fakeIg()), draft.id, { mode: "manual" });
  assert.equal(result.draft.status, DraftStatus.SENT);
  assert.equal(await prisma.message.count({ where: { igMessageId: "mid_out_1" } }), 1);
});

test("draftForManualReply reuses a sendable draft, creates one if missing, refuses decided ones", async () => {
  const pending = await createPendingDraft();
  assert.equal((await draftForManualReply(prisma, pending.messageId, "hi")).id, pending.id);

  const sent = await createPendingDraft({ status: DraftStatus.SENT });
  await assert.rejects(draftForManualReply(prisma, sent.messageId, "hi"), ConflictError);

  const bare = await prisma.message.create({
    data: {
      igMessageId: "mid_bare",
      threadId: pending.threadId,
      senderIgId: "customer_1",
      direction: MessageDirection.IN,
      text: "old message"
    }
  });
  const created = await draftForManualReply(prisma, bare.id, "Typed reply");
  assert.equal(created.source, DraftSource.MANUAL);
  assert.equal(created.status, DraftStatus.PENDING);
});

test("recoverStuckSends fails drafts stuck in SENDING, but not recent ones", async () => {
  const stuck = await createPendingDraft({ status: DraftStatus.SENDING });
  const recent = await createPendingDraft({ status: DraftStatus.SENDING });
  await prisma.$executeRaw`UPDATE "ReplyDraft" SET "updatedAt" = now() - interval '10 minutes' WHERE id = ${stuck.id}`;

  assert.equal(await recoverStuckSends(prisma), 1);
  assert.equal(
    (await prisma.replyDraft.findUniqueOrThrow({ where: { id: stuck.id } })).status,
    DraftStatus.FAILED
  );
  assert.equal(
    (await prisma.replyDraft.findUniqueOrThrow({ where: { id: recent.id } })).status,
    DraftStatus.SENDING
  );
});
