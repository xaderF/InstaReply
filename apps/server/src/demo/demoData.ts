/**
 * Fills the database with clearly fake demo data so the console has something to show
 * without connecting a real Instagram account.
 *
 *   npm run seed
 *
 * Every row it creates uses IDs starting with "demo_". Re-running replaces those rows and
 * leaves everything else alone. The Instagram connection is not touched, so nothing here
 * can cause a real message to be sent.
 */
import "dotenv/config";
import {
  ContactSegment,
  DraftSource,
  DraftStatus,
  HoldReason,
  KnowledgeCategory,
  MessageDirection,
  PrismaClient
} from "@prisma/client";
import { ensureAllPolicies } from "../apps/server/src/services/policy";

export const DEMO_PREFIX = "demo_";

type DemoMessage = {
  /** Minutes before "now" the message arrived. */
  minutesAgo: number;
  direction: MessageDirection;
  text: string;
  intent?: string;
  confidence?: number;
  suggestedReply?: string;
  needsHumanApproval?: boolean;
  /** The ReplyDraft for an inbound message: what the inbox shows. */
  draft?: { status: DraftStatus; holdReason?: HoldReason; source?: DraftSource; ruleId?: string };
  /** Delivery outcome recorded for this message. */
  log?: { status: "SENT" | "SKIPPED" | "ERROR"; error?: string; latencyMs?: number };
};

type DemoConversation = {
  handle: string;
  segment: ContactSegment;
  notes?: string;
  messages: DemoMessage[];
};

const BUSINESS_ID = `${DEMO_PREFIX}business`;

export const DEMO_CONVERSATIONS: DemoConversation[] = [
  {
    handle: "maya",
    segment: ContactSegment.STRANGER,
    messages: [
      {
        minutesAgo: 14,
        direction: MessageDirection.IN,
        draft: { status: DraftStatus.AUTO_SENT, source: DraftSource.RULE, ruleId: "rule_pricing" },
        text: "Hi! How much is the large tote?",
        intent: "pricing",
        confidence: 0.95,
        suggestedReply:
          "Thanks for reaching out. Our pricing depends on your needs. Share what you're looking for and I'll send the best option."
      },
      {
        minutesAgo: 13,
        direction: MessageDirection.OUT,
        text: "Thanks for reaching out. Our pricing depends on your needs. Share what you're looking for and I'll send the best option.",
        log: { status: "SENT", latencyMs: 412 }
      }
    ]
  },
  {
    handle: "jordan",
    segment: ContactSegment.VIP,
    notes: "Wholesale buyer, 3 orders this year",
    messages: [
      {
        minutesAgo: 42,
        direction: MessageDirection.IN,
        text: "Can we do a bulk order of 200 units for our store opening?",
        intent: "order_support",
        confidence: 0.88,
        suggestedReply:
          "I can help with your order. Please share your order number and a short description of the issue.",
        draft: { status: DraftStatus.PENDING, holdReason: HoldReason.POLICY_NO_AUTOSEND },
        log: { status: "SKIPPED", error: "Policy: auto-send disabled for segment VIP" }
      }
    ]
  },
  {
    handle: "sam",
    segment: ContactSegment.KNOWN,
    messages: [
      {
        minutesAgo: 180,
        direction: MessageDirection.IN,
        draft: { status: DraftStatus.AUTO_SENT, source: DraftSource.RULE, ruleId: "rule_shipping" },
        text: "My package says delivered but I can't find it",
        intent: "shipping",
        confidence: 0.9,
        suggestedReply:
          "Happy to help with shipping updates. Send your order number and I'll check status and ETA for you."
      },
      {
        minutesAgo: 179,
        direction: MessageDirection.OUT,
        text: "Happy to help with shipping updates. Send your order number and I'll check status and ETA for you.",
        log: { status: "SENT", latencyMs: 388 }
      },
      {
        minutesAgo: 150,
        direction: MessageDirection.IN,
        text: "It's #48213, thanks!",
        intent: "order_support",
        confidence: 0.55,
        suggestedReply: "Thanks! Let me look into order #48213 and get back to you shortly.",
        needsHumanApproval: true,
        draft: { status: DraftStatus.PENDING, holdReason: HoldReason.LOW_CONFIDENCE },
        log: { status: "SKIPPED", error: "Guardrail: low confidence or human approval required" }
      }
    ]
  },
  {
    handle: "priya",
    segment: ContactSegment.FRIEND,
    messages: [
      {
        minutesAgo: 300,
        direction: MessageDirection.IN,
        text: "omg the new collection looks amazing, are you at the market this weekend?",
        intent: "general_question",
        confidence: 0.82,
        suggestedReply: "Thank you so much! Yes, we'll be there Saturday from 10 to 4.",
        draft: { status: DraftStatus.PENDING, holdReason: HoldReason.POLICY_NO_AUTOSEND },
        log: { status: "SKIPPED", error: "Policy: auto-send disabled for segment FRIEND" }
      }
    ]
  },
  {
    handle: "alex",
    segment: ContactSegment.STRANGER,
    messages: [
      {
        minutesAgo: 1440,
        direction: MessageDirection.IN,
        draft: { status: DraftStatus.AUTO_SENT, source: DraftSource.RULE, ruleId: "rule_refund" },
        text: "I'd like a refund, the strap broke after a week",
        intent: "refund",
        confidence: 0.9,
        suggestedReply:
          "I can help with refund support. Please share your order number and the issue, and we'll review it right away."
      },
      {
        minutesAgo: 1439,
        direction: MessageDirection.OUT,
        text: "I can help with refund support. Please share your order number and the issue, and we'll review it right away.",
        log: { status: "SENT", latencyMs: 455 }
      }
    ]
  },
  {
    handle: "chris",
    segment: ContactSegment.STRANGER,
    messages: [
      {
        minutesAgo: 95,
        direction: MessageDirection.IN,
        text: "Do you ship to Canada?",
        intent: "shipping",
        confidence: 0.9,
        suggestedReply:
          "Happy to help with shipping updates. Send your order number and I'll check status and ETA for you.",
        draft: { status: DraftStatus.FAILED, source: DraftSource.RULE, ruleId: "rule_shipping" },
        log: { status: "ERROR", error: "Meta Graph API error: 400 (demo data)" }
      }
    ]
  }
];

/** Facts for the Knowledge page, so "Try it" has something to answer from. */
export const DEMO_KNOWLEDGE = [
  {
    title: "Large tote",
    content: "$85 CAD. Full-grain leather, holds a 15-inch laptop.",
    category: KnowledgeCategory.PRICING
  },
  {
    title: "Small crossbody",
    content: "$55 CAD. Comes in black, tan and olive.",
    category: KnowledgeCategory.PRICING
  },
  {
    title: "Shipping in Canada",
    content: "Free over $100, otherwise $8 flat. Arrives in 3–5 business days.",
    category: KnowledgeCategory.SHIPPING
  },
  {
    title: "Shipping to the US",
    content: "$15 flat, 5–8 business days. Duties are included.",
    category: KnowledgeCategory.SHIPPING
  },
  {
    title: "Returns",
    content: "30 days, unused, with the tag. Customer pays return shipping unless it's a defect.",
    category: KnowledgeCategory.POLICY
  },
  {
    title: "Repairs",
    content: "Stitching and hardware are covered for one year. Send photos by DM to start.",
    category: KnowledgeCategory.POLICY
  },
  {
    title: "Studio hours",
    content: "Pick-ups Thursday to Saturday, 11am–6pm, by appointment.",
    category: KnowledgeCategory.HOURS
  },
  {
    title: "Custom orders",
    content: "Monogramming is $15. Custom colours take 3 weeks and need a 50% deposit.",
    category: KnowledgeCategory.FAQ
  }
];

const DEMO_PROFILE = {
  name: "Maple & Thread (demo)",
  description: "Handmade leather bags, made to order in a small Montreal studio.",
  tone: "Warm and casual, short sentences, at most one emoji",
  signOff: "— the Maple & Thread team"
};

/** Two weeks of past conversations, so the Analytics page has a shape. Deterministic. */
export const DEMO_HISTORY_DAYS = 14;
const HISTORY_HANDLES = ["noor", "leo", "camille", "dev", "ines"];
const HISTORY_TOPICS = [
  { text: "How much is the small crossbody?", intent: "pricing", ruleId: "rule_pricing" },
  { text: "When will my order ship?", intent: "shipping", ruleId: "rule_shipping" },
  { text: "Can I return it if it doesn't fit my laptop?", intent: "refund", ruleId: "rule_refund" },
  { text: "Do you do monogramming?", intent: "general_question", ruleId: null },
  { text: "Is the tan colour back in stock?", intent: "general_question", ruleId: null }
] as const;

/** Made-up Instagram profiles for the demo contacts (what the profile lookup would fill in). */
const DEMO_PROFILES: Record<string, { username: string; name: string }> = {
  maya: { username: "maya.makes.things", name: "Maya Chen" },
  jordan: { username: "jordan_runs", name: "Jordan Lee" },
  sam: { username: "sam.okafor", name: "Sam Okafor" },
  priya: { username: "priyaaa.s", name: "Priya Sharma" },
  alex: { username: "alexbuildsstuff", name: "Alex Rivera" },
  chris: { username: "chris.studio", name: "Chris Tanaka" },
  noor: { username: "noor.reads", name: "Noor Haddad" },
  leo: { username: "leo_on_film", name: "Leo Martin" },
  camille: { username: "camille.dsgn", name: "Camille Dubois" },
  dev: { username: "dev.patel", name: "Dev Patel" },
  ines: { username: "ines.travels", name: "Inês Costa" }
};

function demoProfile(handle: string, at: Date) {
  const profile = DEMO_PROFILES[handle];
  return {
    username: profile?.username ?? handle,
    name: profile?.name ?? null,
    profilePicUrl: null,
    // Marks the lookup as done, so the worker never asks Meta about a demo ID.
    profileFetchedAt: at
  };
}

/** A tiny seeded random generator, so every run produces the same history. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

/** Removes previous demo rows (children first, to satisfy foreign keys). */
export async function clearDemoData(prisma: PrismaClient): Promise<void> {
  await prisma.knowledgeEntry.deleteMany({ where: { id: { startsWith: DEMO_PREFIX } } });
  await prisma.llmCall.deleteMany({ where: { id: { startsWith: DEMO_PREFIX } } });
  const demoMessages = { igMessageId: { startsWith: DEMO_PREFIX } };
  await prisma.replyDraft.deleteMany({ where: { message: demoMessages } });
  await prisma.deliveryLog.deleteMany({ where: { message: demoMessages } });
  await prisma.message.deleteMany({ where: demoMessages });
  await prisma.thread.deleteMany({ where: { igThreadId: { startsWith: DEMO_PREFIX } } });
  await prisma.contact.deleteMany({ where: { senderIgId: { startsWith: DEMO_PREFIX } } });
}

export async function seedDemoData(
  prisma: PrismaClient,
  now: Date = new Date()
): Promise<{ contacts: number; messages: number }> {
  await clearDemoData(prisma);
  await ensureAllPolicies(prisma);

  // Link rule drafts only to rules that still exist (they're editable, so may be deleted).
  const existingRules = new Set(
    (await prisma.replyRule.findMany({ select: { id: true } })).map((rule) => rule.id)
  );
  const ruleIdIfExists = (id: string | null | undefined) =>
    id && existingRules.has(id) ? id : null;

  await prisma.knowledgeEntry.createMany({
    data: DEMO_KNOWLEDGE.map((entry, index) => ({ ...entry, id: `${DEMO_PREFIX}kb_${index + 1}` }))
  });
  // Never overwrite a real profile.
  if ((await prisma.businessProfile.count()) === 0) {
    await prisma.businessProfile.create({ data: DEMO_PROFILE });
  }

  let messageCount = 0;

  for (const conversation of DEMO_CONVERSATIONS) {
    const senderIgId = `${DEMO_PREFIX}${conversation.handle}`;
    const lastActivity = new Date(now.getTime() - conversation.messages[0].minutesAgo * 60_000);

    await prisma.contact.create({
      data: {
        senderIgId,
        segment: conversation.segment,
        notes: conversation.notes ?? null,
        ...demoProfile(conversation.handle, now),
        updatedAt: lastActivity
      }
    });

    const thread = await prisma.thread.create({
      data: { igThreadId: `${DEMO_PREFIX}thread_${conversation.handle}` }
    });

    let awaitingReplyDraftId: string | null = null;

    for (const [index, message] of conversation.messages.entries()) {
      const created = await prisma.message.create({
        data: {
          igMessageId: `${DEMO_PREFIX}${conversation.handle}_${index + 1}`,
          threadId: thread.id,
          senderIgId: message.direction === MessageDirection.OUT ? BUSINESS_ID : senderIgId,
          direction: message.direction,
          text: message.text,
          receivedAt: new Date(now.getTime() - message.minutesAgo * 60_000),
          intent: message.intent ?? null,
          confidence: message.confidence ?? null,
          suggestedReply: message.suggestedReply ?? null,
          needsHumanApproval: message.needsHumanApproval ?? false
        }
      });
      messageCount += 1;

      if (message.draft && message.suggestedReply) {
        const draft = await prisma.replyDraft.create({
          data: {
            messageId: created.id,
            threadId: thread.id,
            text: message.suggestedReply,
            source: message.draft.source ?? DraftSource.LLM,
            ruleId: ruleIdIfExists(message.draft.ruleId),
            intent: message.intent ?? "unknown",
            confidence: message.confidence ?? 0,
            status: message.draft.status,
            holdReason: message.draft.holdReason ?? null,
            createdAt: created.receivedAt
          }
        });
        awaitingReplyDraftId = message.draft.status === DraftStatus.AUTO_SENT ? draft.id : null;
      } else if (message.direction === MessageDirection.OUT && awaitingReplyDraftId) {
        await prisma.replyDraft.update({
          where: { id: awaitingReplyDraftId },
          data: { sentMessageId: created.id, decidedAt: created.receivedAt }
        });
        awaitingReplyDraftId = null;
      }

      if (message.log) {
        await prisma.deliveryLog.create({
          data: {
            messageId: created.id,
            status: message.log.status,
            error: message.log.error ?? null,
            latencyMs: message.log.latencyMs ?? null
          }
        });
      }
    }
  }

  messageCount += await seedHistory(prisma, now, ruleIdIfExists);

  return { contacts: DEMO_CONVERSATIONS.length + HISTORY_HANDLES.length, messages: messageCount };
}

/** Days 1–14 ago: a few conversations a day, each answered automatically, by you, or not at all. */
async function seedHistory(
  prisma: PrismaClient,
  now: Date,
  ruleIdIfExists: (id: string | null | undefined) => string | null
): Promise<number> {
  const next = random(42);
  let messages = 0;
  let llmCalls = 0;

  for (const handle of HISTORY_HANDLES) {
    await prisma.contact.create({
      data: {
        senderIgId: `${DEMO_PREFIX}${handle}`,
        segment: ContactSegment.KNOWN,
        ...demoProfile(handle, now)
      }
    });
  }

  for (let day = DEMO_HISTORY_DAYS; day >= 1; day -= 1) {
    const perDay = 2 + Math.floor(next() * 5);
    for (let i = 0; i < perDay; i += 1) {
      const handle = HISTORY_HANDLES[Math.floor(next() * HISTORY_HANDLES.length)];
      const topic = HISTORY_TOPICS[Math.floor(next() * HISTORY_TOPICS.length)];
      const ruleId = ruleIdIfExists(topic.ruleId);
      const key = `${DEMO_PREFIX}h${day}_${i}`;
      const receivedAt = new Date(
        now.getTime() - day * 86_400_000 + Math.floor(next() * 10 * 3_600_000)
      );
      const roll = next();
      const status =
        ruleId && roll < 0.75
          ? DraftStatus.AUTO_SENT
          : roll < 0.85
            ? DraftStatus.SENT
            : roll < 0.93
              ? DraftStatus.REJECTED
              : DraftStatus.EXPIRED;
      const replyText = ruleId ? "(rule reply)" : "Yes! Happy to help with that.";

      const thread = await prisma.thread.create({ data: { igThreadId: `${key}_thread` } });
      const inbound = await prisma.message.create({
        data: {
          igMessageId: `${key}_in`,
          threadId: thread.id,
          senderIgId: `${DEMO_PREFIX}${handle}`,
          direction: MessageDirection.IN,
          text: topic.text,
          receivedAt
        }
      });
      messages += 1;

      let sentMessageId: string | null = null;
      let decidedAt: Date | null = null;
      if (status === DraftStatus.AUTO_SENT || status === DraftStatus.SENT) {
        // Automatic replies go out in seconds; yours take minutes to a few hours.
        const delayMs =
          status === DraftStatus.AUTO_SENT
            ? 2_000 + next() * 6_000
            : 5 * 60_000 + next() * 3 * 3_600_000;
        decidedAt = new Date(receivedAt.getTime() + delayMs);
        const outbound = await prisma.message.create({
          data: {
            igMessageId: `${key}_out`,
            threadId: thread.id,
            senderIgId: BUSINESS_ID,
            direction: MessageDirection.OUT,
            text: replyText,
            receivedAt: decidedAt
          }
        });
        messages += 1;
        sentMessageId = outbound.id;
        await prisma.deliveryLog.create({
          data: {
            messageId: outbound.id,
            status: status === DraftStatus.AUTO_SENT ? "SENT" : "SENT_MANUAL",
            latencyMs: 300 + Math.floor(next() * 300),
            createdAt: decidedAt
          }
        });
      } else if (status === DraftStatus.REJECTED) {
        decidedAt = new Date(receivedAt.getTime() + 30 * 60_000);
      }

      await prisma.replyDraft.create({
        data: {
          messageId: inbound.id,
          threadId: thread.id,
          text: replyText,
          finalText: status === DraftStatus.SENT && next() < 0.4 ? `${replyText} 🙂` : null,
          source: ruleId ? DraftSource.RULE : DraftSource.LLM,
          ruleId,
          intent: topic.intent,
          confidence: ruleId ? 0.9 : 0.7,
          status,
          holdReason: status === DraftStatus.AUTO_SENT ? null : HoldReason.POLICY_NEEDS_APPROVAL,
          sentMessageId,
          decidedAt,
          createdAt: receivedAt
        }
      });

      if (!ruleId) {
        llmCalls += 1;
        await prisma.llmCall.create({
          data: {
            id: `${DEMO_PREFIX}llm_${llmCalls}`,
            provider: "anthropic",
            model: "claude-opus-5-5 (demo)",
            inputTokens: 300 + Math.floor(next() * 200),
            outputTokens: 60 + Math.floor(next() * 80),
            cacheReadTokens: 1_800,
            cacheWriteTokens: 0,
            latencyMs: 900 + Math.floor(next() * 1_500),
            ok: true,
            createdAt: new Date(receivedAt.getTime() + 1_000)
          }
        });
      }
    }
  }

  return messages;
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to seed demo data with NODE_ENV=production.");
  }

  const prisma = new PrismaClient();
  try {
    const result = await seedDemoData(prisma);
    console.log(
      `Seeded ${result.contacts} demo contacts and ${result.messages} messages. Open /app to see them.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
