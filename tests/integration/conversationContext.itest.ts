import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { MessageDirection } from "@prisma/client";
import { createWebhookWorker } from "../../apps/server/src/routes/webhook";
import { buildHistory } from "../../apps/server/src/services/conversationContext";
import { DraftInput } from "../../apps/server/src/types/llm";
import { createTestEnv } from "../helpers/env";
import { createTestPrisma, resetDatabase } from "./db";
import { StaticRulesService } from "../../apps/server/src/services/rules";

const prisma = createTestPrisma();

beforeEach(() => resetDatabase(prisma));
after(() => prisma.$disconnect());

const base = new Date("2026-06-01T12:00:00Z");
const at = (minutes: number) => new Date(base.getTime() + minutes * 60_000);

async function thread() {
  return prisma.thread.create({ data: { igThreadId: `t_${Math.random()}` } });
}

async function message(
  threadId: string,
  minutes: number,
  direction: MessageDirection,
  text: string | null
) {
  return prisma.message.create({
    data: {
      igMessageId: `m_${Math.random()}`,
      threadId,
      senderIgId: direction === MessageDirection.IN ? "customer" : "business",
      direction,
      text,
      receivedAt: at(minutes)
    }
  });
}

test("history is chronological, excludes the current and later messages, skips empty ones", async () => {
  const t = await thread();
  const other = await thread();
  await message(t.id, 0, MessageDirection.IN, "do you ship to canada?");
  await message(t.id, 1, MessageDirection.OUT, "We do!");
  await message(t.id, 2, MessageDirection.IN, null);
  await message(other.id, 3, MessageDirection.IN, "different conversation");
  const current = await message(t.id, 4, MessageDirection.IN, "how much is it");
  await message(t.id, 5, MessageDirection.IN, "hello?");

  const history = await buildHistory(prisma, current);
  assert.deepEqual(
    history.map((h) => [h.direction, h.text]),
    [
      ["IN", "do you ship to canada?"],
      ["OUT", "We do!"]
    ]
  );
});

test("history drops the oldest messages first to fit the budgets", async () => {
  const t = await thread();
  for (let i = 1; i <= 5; i += 1) {
    await message(t.id, i, MessageDirection.IN, `message ${i}`); // 9 characters each
  }
  const current = await message(t.id, 10, MessageDirection.IN, "latest");

  const byChars = await buildHistory(prisma, current, { maxChars: 20 });
  assert.deepEqual(
    byChars.map((h) => h.text),
    ["message 4", "message 5"]
  );

  const byCount = await buildHistory(prisma, current, { maxMessages: 3 });
  assert.deepEqual(
    byCount.map((h) => h.text),
    ["message 3", "message 4", "message 5"]
  );
});

test("the worker passes the conversation, including the business's own echoes, to the LLM", async () => {
  const inputs: DraftInput[] = [];
  const worker = createWebhookWorker({
    env: createTestEnv(),
    logger: { info() {}, warn() {}, error() {} } as never,
    prisma,
    rules: new StaticRulesService([]),
    llm: {
      generateDraft: async (input) => {
        inputs.push(input);
        return {
          intent: "general_question",
          confidence: 0.3,
          reply: "Let me check",
          needs_human_approval: false
        };
      }
    },
    ig: { sendMessage: async () => ({ messageId: `out_${Math.random()}`, latencyMs: 1 }) }
  });

  const job = (id: string, text: string, isEcho = false) => ({
    messageId: id,
    senderId: isEcho ? "ig_biz_id" : "customer_1",
    text,
    timestamp: Date.now(),
    threadId: "conv_1",
    isEcho,
    isFromSelfOrSystem: isEcho,
    rawPayload: {}
  });

  await worker(job("m1", "is the blue tote in stock?"));
  await worker(job("m2", "Yes! We have 3 left.", true));
  await worker(job("m3", "great, can you hold one?"));

  const last = inputs[inputs.length - 1];
  assert.equal(last.latestMessage, "great, can you hold one?");
  assert.equal(last.contactSegment, "STRANGER");
  assert.deepEqual(
    last.history.map((h) => [h.direction, h.text]),
    [
      ["IN", "is the blue tote in stock?"],
      ["OUT", "Yes! We have 3 left."]
    ]
  );
});
