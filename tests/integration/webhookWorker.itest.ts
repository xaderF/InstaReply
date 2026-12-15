import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import {
  ContactSegment,
  DraftSource,
  DraftStatus,
  HoldReason,
  MessageDirection
} from "@prisma/client";
import { createWebhookWorker } from "../../apps/server/src/routes/webhook";
import { IgService } from "../../apps/server/src/services/ig";
import { DbRulesService } from "../../apps/server/src/services/rules";
import { LlmDraft } from "../../apps/server/src/types/llm";
import { ParsedWebhookJob } from "../../apps/server/src/types/meta";
import { createTestEnv } from "../helpers/env";
import { createTestPrisma, resetDatabase, seedDefaultRules } from "./db";

const prisma = createTestPrisma();
const silentLogger = { info() {}, warn() {}, error() {} } as never;

beforeEach(async () => {
  await resetDatabase(prisma);
  await seedDefaultRules(prisma);
});
after(() => prisma.$disconnect());

let jobCounter = 0;
function job(overrides: Partial<ParsedWebhookJob> = {}): ParsedWebhookJob {
  jobCounter += 1;
  return {
    messageId: `mid_${jobCounter}`,
    senderId: "customer_1",
    text: "How much does this cost?",
    timestamp: Date.now(),
    threadId: "thread_1",
    isEcho: false,
    isFromSelfOrSystem: false,
    rawPayload: { object: "instagram", entry: [] },
    ...overrides
  };
}

function setup(opts: { llmDraft?: LlmDraft; igFails?: boolean } = {}) {
  const sent: Array<{ to: string; text: string }> = [];
  const ig: IgService = {
    async sendMessage(to, text) {
      if (opts.igFails) throw new Error("Meta Graph API error: 500");
      sent.push({ to, text });
      return { messageId: `out_${sent.length}_${Date.now()}`, latencyMs: 5 };
    }
  };
  const worker = createWebhookWorker({
    env: createTestEnv(),
    logger: silentLogger,
    prisma,
    rules: new DbRulesService(prisma),
    llm: {
      generateDraft: async () =>
        opts.llmDraft ?? {
          intent: "general_question",
          confidence: 0.9,
          reply: "LLM reply",
          needs_human_approval: false
        }
    },
    ig
  });
  return { worker, sent };
}

const draftFor = async (igMessageId: string) =>
  prisma.replyDraft.findFirstOrThrow({ where: { message: { igMessageId } } });

test("a confident rule draft for a STRANGER is sent automatically", async () => {
  const { worker, sent } = setup();
  const incoming = job();
  await worker(incoming);

  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "customer_1");
  const draft = await draftFor(incoming.messageId);
  assert.equal(draft.status, DraftStatus.AUTO_SENT);
  assert.equal(draft.source, DraftSource.RULE);
  assert.equal(draft.intent, "pricing");
  assert.ok(draft.sentMessageId);
  assert.equal(await prisma.message.count({ where: { direction: MessageDirection.OUT } }), 1);
});

test("FRIEND and VIP contacts are held for approval with the policy reason", async () => {
  const { worker, sent } = setup();
  await prisma.contact.create({ data: { senderIgId: "friend", segment: ContactSegment.FRIEND } });
  await prisma.contact.create({ data: { senderIgId: "vip", segment: ContactSegment.VIP } });

  const fromFriend = job({ senderId: "friend", threadId: "t_friend" });
  const fromVip = job({ senderId: "vip", threadId: "t_vip" });
  await worker(fromFriend);
  await worker(fromVip);

  assert.equal(sent.length, 0);
  for (const incoming of [fromFriend, fromVip]) {
    const draft = await draftFor(incoming.messageId);
    assert.equal(draft.status, DraftStatus.PENDING);
    assert.equal(draft.holdReason, HoldReason.POLICY_NO_AUTOSEND);
  }
});

test("a low-confidence LLM draft is held with LOW_CONFIDENCE", async () => {
  const { worker, sent } = setup({
    llmDraft: { intent: "unknown", confidence: 0.3, reply: "Not sure", needs_human_approval: false }
  });
  const incoming = job({ text: "Tell me about your vibe" });
  await worker(incoming);

  assert.equal(sent.length, 0);
  const draft = await draftFor(incoming.messageId);
  assert.equal(draft.source, DraftSource.LLM);
  assert.equal(draft.holdReason, HoldReason.LOW_CONFIDENCE);
});

test("a failed auto-send leaves a FAILED draft and an ERROR delivery log", async () => {
  const { worker } = setup({ igFails: true });
  const incoming = job();
  await worker(incoming);

  const draft = await draftFor(incoming.messageId);
  assert.equal(draft.status, DraftStatus.FAILED);
  const log = await prisma.deliveryLog.findFirstOrThrow({ where: { messageId: draft.messageId } });
  assert.equal(log.status, "ERROR");
});

test("a new customer message supersedes the thread's older pending draft", async () => {
  const { worker } = setup();
  await prisma.contact.create({ data: { senderIgId: "vip", segment: ContactSegment.VIP } });

  const first = job({ senderId: "vip", threadId: "t_vip", text: "Hi" });
  const second = job({ senderId: "vip", threadId: "t_vip", text: "Hello?" });
  await worker(first);
  await worker(second);

  assert.equal((await draftFor(first.messageId)).status, DraftStatus.SUPERSEDED);
  assert.equal((await draftFor(second.messageId)).status, DraftStatus.PENDING);
  assert.equal(await prisma.replyDraft.count({ where: { status: DraftStatus.PENDING } }), 1);
});

test("duplicates, empty messages and echoes get no draft", async () => {
  const { worker, sent } = setup();
  const original = job();
  await worker(original);
  await worker({ ...original });
  await worker(job({ text: "   " }));
  await worker(
    job({
      senderId: "ig_biz_id",
      text: "sent from the app",
      isEcho: true,
      isFromSelfOrSystem: true
    })
  );

  assert.equal(sent.length, 1, "the duplicate didn't send twice");
  assert.equal(await prisma.replyDraft.count(), 1);
  const echo = await prisma.message.findFirstOrThrow({ where: { text: "sent from the app" } });
  assert.equal(echo.direction, MessageDirection.OUT);
});

test("a rule draft is linked to its rule and counted", async () => {
  const { worker } = setup();
  const incoming = job({ text: "Where is my delivery?" });
  await worker(incoming);

  const draft = await draftFor(incoming.messageId);
  assert.equal(draft.ruleId, "rule_shipping");
  const rule = await prisma.replyRule.findUniqueOrThrow({ where: { id: "rule_shipping" } });
  assert.equal(rule.timesMatched, 1);
  assert.ok(rule.lastMatchedAt);
});

// ---- profiles ----

test("a new contact's Instagram profile is looked up once, after the reply", async () => {
  const order: string[] = [];
  const lookups: string[] = [];
  const ig: IgService = {
    async sendMessage() {
      order.push("send");
      return { messageId: `out_${Date.now()}_${Math.random()}`, latencyMs: 1 };
    },
    async getProfile(id) {
      order.push("profile");
      lookups.push(id);
      return { username: "maya.designs", name: "Maya", profilePicUrl: "https://pic" };
    }
  };
  const worker = createWebhookWorker({
    env: createTestEnv(),
    logger: silentLogger,
    prisma,
    rules: new DbRulesService(prisma),
    llm: {
      generateDraft: async () => ({
        intent: "general_question",
        confidence: 0.9,
        reply: "LLM reply",
        needs_human_approval: false
      })
    },
    ig
  });

  await worker(job({ senderId: "maya_id", threadId: "t_maya" }));
  await worker(job({ senderId: "maya_id", threadId: "t_maya" }));

  assert.deepEqual(lookups, ["maya_id"]);
  assert.deepEqual(order.slice(0, 2), ["send", "profile"]);
  const contact = await prisma.contact.findUniqueOrThrow({ where: { senderIgId: "maya_id" } });
  assert.equal(contact.username, "maya.designs");
  assert.equal(contact.profilePicUrl, "https://pic");
  assert.ok(contact.profileFetchedAt);
});

test("a failed profile lookup doesn't affect the reply and isn't retried right away", async () => {
  let lookups = 0;
  const sent: string[] = [];
  const ig: IgService = {
    async sendMessage(_to, text) {
      sent.push(text);
      return { messageId: `out_${Date.now()}_${Math.random()}`, latencyMs: 1 };
    },
    async getProfile() {
      lookups += 1;
      throw new Error("permission denied");
    }
  };
  const worker = createWebhookWorker({
    env: createTestEnv(),
    logger: silentLogger,
    prisma,
    rules: new DbRulesService(prisma),
    llm: {
      generateDraft: async () => ({
        intent: "general_question",
        confidence: 0.9,
        reply: "LLM reply",
        needs_human_approval: false
      })
    },
    ig
  });

  await worker(job({ senderId: "private_id", threadId: "t_private" }));
  await worker(job({ senderId: "private_id", threadId: "t_private" }));

  assert.equal(sent.length, 2);
  assert.equal(lookups, 1);
  const contact = await prisma.contact.findUniqueOrThrow({ where: { senderIgId: "private_id" } });
  assert.equal(contact.username, null);
  assert.ok(contact.profileFetchedAt);
});
