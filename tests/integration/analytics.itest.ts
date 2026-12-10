import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { DraftSource, DraftStatus, MessageDirection } from "@prisma/client";
import { AnalyticsService } from "../../apps/server/src/services/analytics";
import { createTestPrisma, resetDatabase, seedDefaultRules } from "./db";

const prisma = createTestPrisma();
const NOW = new Date("2026-12-10T12:00:00Z");

beforeEach(async () => {
  await resetDatabase(prisma);
  await seedDefaultRules(prisma);
});
after(() => prisma.$disconnect());

let n = 0;
/** One inbound message, optionally with a draft and the reply that went out. */
async function conversation(opts: {
  at: string;
  status?: DraftStatus;
  replyAfterSec?: number;
  source?: DraftSource;
  intent?: string;
  ruleId?: string;
  edited?: boolean;
}) {
  n += 1;
  const thread = await prisma.thread.create({ data: { igThreadId: `t${n}` } });
  const at = new Date(opts.at);
  const inbound = await prisma.message.create({
    data: {
      igMessageId: `in${n}`,
      threadId: thread.id,
      senderIgId: `cust${n}`,
      direction: MessageDirection.IN,
      text: "hi",
      receivedAt: at
    }
  });
  if (!opts.status) return;
  let sentMessageId: string | null = null;
  if (opts.replyAfterSec !== undefined) {
    const out = await prisma.message.create({
      data: {
        igMessageId: `out${n}`,
        threadId: thread.id,
        senderIgId: "biz",
        direction: MessageDirection.OUT,
        text: "reply",
        receivedAt: new Date(at.getTime() + opts.replyAfterSec * 1000)
      }
    });
    sentMessageId = out.id;
  }
  await prisma.replyDraft.create({
    data: {
      messageId: inbound.id,
      threadId: thread.id,
      text: "draft",
      finalText: opts.edited ? "edited draft" : null,
      source: opts.source ?? DraftSource.LLM,
      intent: opts.intent ?? "general_question",
      ruleId: opts.ruleId ?? null,
      confidence: 0.9,
      status: opts.status,
      sentMessageId,
      createdAt: at
    }
  });
}

test("time zone edge case: 23:30 in Toronto is that Toronto day, not the next UTC day", async () => {
  // 2026-12-09 23:30 in Toronto = 2026-12-10 04:30 UTC.
  await conversation({ at: "2026-12-10T04:30:00Z" });
  const service = new AnalyticsService(prisma, null, () => NOW);

  const toronto = await service.summary({
    tz: "America/Toronto",
    from: "2026-12-09",
    to: "2026-12-10"
  });
  assert.deepEqual(
    toronto.daily.map((d) => [d.day, d.messages]),
    [
      ["2026-12-09", 1],
      ["2026-12-10", 0]
    ]
  );

  const utc = await service.summary({ tz: "UTC", from: "2026-12-09", to: "2026-12-10" });
  assert.deepEqual(
    utc.daily.map((d) => [d.day, d.messages]),
    [
      ["2026-12-09", 0],
      ["2026-12-10", 1]
    ]
  );

  // Range edges follow the zone too: Toronto's Dec 10 ends at 05:00 UTC on Dec 11.
  const dec10Only = await service.summary({
    tz: "America/Toronto",
    from: "2026-12-10",
    to: "2026-12-10"
  });
  assert.equal(dec10Only.totals.messages, 0);
});

test("exact numbers for outcomes, automation, reply times, sources, intents and rules", async () => {
  const day = "2026-12-05T";
  await conversation({
    at: `${day}10:00:00Z`,
    status: "AUTO_SENT",
    replyAfterSec: 4,
    source: "RULE",
    intent: "pricing",
    ruleId: "rule_pricing"
  });
  await conversation({
    at: `${day}11:00:00Z`,
    status: "AUTO_SENT",
    replyAfterSec: 6,
    source: "RULE",
    intent: "pricing",
    ruleId: "rule_pricing"
  });
  await conversation({
    at: `${day}12:00:00Z`,
    status: "SENT",
    replyAfterSec: 600,
    intent: "shipping"
  });
  await conversation({
    at: `${day}13:00:00Z`,
    status: "SENT",
    replyAfterSec: 1800,
    edited: true,
    intent: "shipping",
    ruleId: "rule_shipping",
    source: "RULE"
  });
  await conversation({ at: `${day}14:00:00Z`, status: "REJECTED", intent: "refund" });
  await conversation({ at: `${day}15:00:00Z`, status: "PENDING" });
  await conversation({ at: `${day}16:00:00Z`, status: "SUPERSEDED" });
  await conversation({ at: `${day}17:00:00Z` }); // no draft (e.g. empty message)
  await conversation({ at: "2026-10-01T10:00:00Z", status: "AUTO_SENT", replyAfterSec: 1 }); // outside the range

  const s = await new AnalyticsService(prisma, null, () => NOW).summary({
    tz: "UTC",
    from: "2026-12-01",
    to: "2026-12-07"
  });

  assert.equal(s.totals.messages, 8);
  assert.equal(s.totals.drafts, 6, "superseded drafts don't count");
  assert.equal(s.totals.automationRate, 2 / 6);
  assert.deepEqual(s.outcomes, {
    autoSent: 2,
    approved: 1,
    edited: 1,
    rejected: 1,
    expired: 0,
    failed: 0,
    pending: 1
  });
  assert.deepEqual(
    s.daily.find((d) => d.day === "2026-12-05"),
    { day: "2026-12-05", messages: 8, autoSent: 2, manualSent: 2 }
  );
  assert.equal(s.daily.length, 7, "every day in the range, including empty ones");

  assert.deepEqual(s.timeToReply.auto, { p50: 5, p90: 5.8, count: 2 });
  assert.deepEqual(s.timeToReply.manual, { p50: 1200, p90: 1680, count: 2 });

  assert.deepEqual(s.sources, [
    { source: "LLM", count: 3 },
    { source: "RULE", count: 3 }
  ]);
  assert.deepEqual(s.intents, [
    { intent: "pricing", count: 2 },
    { intent: "shipping", count: 2 },
    { intent: "general_question", count: 1 },
    { intent: "refund", count: 1 }
  ]);
  assert.deepEqual(s.topRules, [
    { id: "rule_pricing", name: "Pricing", matches: 2 },
    { id: "rule_shipping", name: "Shipping", matches: 1 }
  ]);
});

test("send errors, recent failures and AI usage with an estimated cost", async () => {
  await conversation({ at: "2026-12-05T10:00:00Z", status: "AUTO_SENT", replyAfterSec: 2 });
  const message = await prisma.message.findFirstOrThrow({ where: { direction: "IN" } });
  const at = new Date("2026-12-05T10:00:05Z");
  await prisma.deliveryLog.createMany({
    data: [
      { messageId: message.id, status: "SENT", createdAt: at },
      { messageId: message.id, status: "SENT_MANUAL", createdAt: at },
      { messageId: message.id, status: "SKIPPED", createdAt: at },
      { messageId: message.id, status: "ERROR", error: "Meta Graph API error: 500", createdAt: at }
    ]
  });
  const llmCall = { provider: "anthropic", model: "m", latencyMs: 0, ok: true, createdAt: at };
  await prisma.llmCall.createMany({
    data: [
      {
        ...llmCall,
        inputTokens: 1000,
        outputTokens: 100,
        cacheReadTokens: 5000,
        cacheWriteTokens: 0,
        latencyMs: 800
      },
      {
        ...llmCall,
        inputTokens: 1000,
        outputTokens: 300,
        cacheReadTokens: 5000,
        cacheWriteTokens: 2000,
        latencyMs: 1200
      },
      { ...llmCall, ok: false, error: "overloaded", latencyMs: 30000 }
    ]
  });

  const prices = { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 };
  const s = await new AnalyticsService(prisma, prices, () => NOW).summary({
    tz: "UTC",
    from: "2026-12-01",
    to: "2026-12-07"
  });

  assert.equal(s.totals.sendErrorRate, 1 / 3, "skips aren't sends");
  assert.deepEqual(s.recentFailures, [
    { at: at.toISOString(), customer: message.senderIgId, error: "Meta Graph API error: 500" }
  ]);
  assert.deepEqual(
    { ...s.llm },
    {
      calls: 3,
      failed: 1,
      inputTokens: 2000,
      outputTokens: 400,
      cacheReadTokens: 10000,
      cacheWriteTokens: 2000,
      p50LatencyMs: 1200,
      // (2000×10 + 400×50 + 10000×1 + 2000×12.5) / 1M
      estimatedCostUsd: 0.075
    }
  );
});

test("an empty range gives zeros and nulls, not errors", async () => {
  const s = await new AnalyticsService(prisma, null, () => NOW).summary({ tz: "UTC" });
  assert.equal(s.range.to, "2026-12-10");
  assert.equal(s.daily.length, 30);
  assert.equal(s.totals.automationRate, null);
  assert.equal(s.totals.sendErrorRate, null);
  assert.deepEqual(s.timeToReply.auto, { p50: null, p90: null, count: 0 });
  assert.equal(s.llm.p50LatencyMs, null);
  assert.equal(s.llm.estimatedCostUsd, null);
});

test("results are cached for a minute", async () => {
  let now = NOW.getTime();
  const service = new AnalyticsService(prisma, null, () => new Date(now));
  const query = { tz: "UTC", from: "2026-12-01", to: "2026-12-07" };
  assert.equal((await service.summary(query)).totals.messages, 0);

  await conversation({ at: "2026-12-05T10:00:00Z" });
  assert.equal((await service.summary(query)).totals.messages, 0, "still cached");
  now += 61_000;
  assert.equal((await service.summary(query)).totals.messages, 1);
});
