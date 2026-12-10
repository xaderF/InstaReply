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
  draft?: { status: DraftStatus; holdReason?: HoldReason; source?: DraftSource };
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
        draft: { status: DraftStatus.AUTO_SENT, source: DraftSource.RULE },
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
        draft: { status: DraftStatus.AUTO_SENT, source: DraftSource.RULE },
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
        draft: { status: DraftStatus.AUTO_SENT, source: DraftSource.RULE },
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
        draft: { status: DraftStatus.FAILED, source: DraftSource.RULE },
        log: { status: "ERROR", error: "Meta Graph API error: 400 (demo data)" }
      }
    ]
  }
];

/** Removes previous demo rows (children first, to satisfy foreign keys). */
export async function clearDemoData(prisma: PrismaClient): Promise<void> {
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

  let messageCount = 0;

  for (const conversation of DEMO_CONVERSATIONS) {
    const senderIgId = `${DEMO_PREFIX}${conversation.handle}`;
    const lastActivity = new Date(now.getTime() - conversation.messages[0].minutesAgo * 60_000);

    await prisma.contact.create({
      data: {
        senderIgId,
        segment: conversation.segment,
        notes: conversation.notes ?? null,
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

  return { contacts: DEMO_CONVERSATIONS.length, messages: messageCount };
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
