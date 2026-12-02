import { ContactSegment, MessageDirection, PrismaClient } from "@prisma/client";
import { Env } from "../config/env";
import {
  getOrCreateInstagramConnection,
  PublicConnection,
  toPublicConnection
} from "./connection";
import { ensureAllPolicies } from "./policy";

/** Everything the console needs on load, assembled into one JSON payload. */
export type ConsoleState = {
  connection: PublicConnection;
  policies: Array<{
    segment: string;
    autoSend: boolean;
    requireHumanApproval: boolean;
    template: string | null;
  }>;
  contacts: Array<{ senderIgId: string; segment: string }>;
  messages: Array<{
    id: string;
    senderIgId: string;
    segment: string;
    text: string;
    intent: string | null;
    confidence: number | null;
    suggestedReply: string | null;
    needsHumanApproval: boolean;
    receivedAt: string;
  }>;
  accountSummaries: Array<{
    senderIgId: string;
    segment: string;
    inboundCount: number;
    lastInboundAt: string;
    lastInboundText: string;
    lastAutomatedReplyAt: string | null;
  }>;
};

export async function loadConsoleState(prisma: PrismaClient): Promise<ConsoleState> {
  const connection = await getOrCreateInstagramConnection(prisma);
  const policies = await ensureAllPolicies(prisma);
  const contacts = await prisma.contact.findMany({
    orderBy: { updatedAt: "desc" },
    take: 50
  });
  const segmentBySender = new Map(
    contacts.map((contact) => [contact.senderIgId, contact.segment])
  );
  const recentMessages = await prisma.message.findMany({
    orderBy: { receivedAt: "desc" },
    take: 500
  });
  const inboundMessages = recentMessages.filter(
    (message) => message.direction === MessageDirection.IN
  );
  const outboundMessages = recentMessages.filter(
    (message) => message.direction === MessageDirection.OUT
  );
  const latestOutboundByThread = new Map<string, Date>();
  for (const outbound of outboundMessages) {
    const existing = latestOutboundByThread.get(outbound.threadId);
    if (!existing || outbound.receivedAt > existing) {
      latestOutboundByThread.set(outbound.threadId, outbound.receivedAt);
    }
  }

  const summaryBySender = new Map<
    string,
    {
      senderIgId: string;
      segment: ContactSegment;
      inboundCount: number;
      lastInboundAt: Date;
      lastInboundText: string;
      threadIds: Set<string>;
      lastAutomatedReplyAt: Date | null;
    }
  >();

  for (const inbound of inboundMessages) {
    const existing = summaryBySender.get(inbound.senderIgId);
    if (existing) {
      existing.inboundCount += 1;
      existing.threadIds.add(inbound.threadId);
      if (inbound.receivedAt > existing.lastInboundAt) {
        existing.lastInboundAt = inbound.receivedAt;
        existing.lastInboundText = inbound.text ?? "";
      }
      continue;
    }

    summaryBySender.set(inbound.senderIgId, {
      senderIgId: inbound.senderIgId,
      segment: segmentBySender.get(inbound.senderIgId) ?? ContactSegment.STRANGER,
      inboundCount: 1,
      lastInboundAt: inbound.receivedAt,
      lastInboundText: inbound.text ?? "",
      threadIds: new Set([inbound.threadId]),
      lastAutomatedReplyAt: null
    });
  }

  for (const summary of summaryBySender.values()) {
    let latest: Date | null = null;
    for (const threadId of summary.threadIds) {
      const outboundAt = latestOutboundByThread.get(threadId);
      if (outboundAt && (!latest || outboundAt > latest)) {
        latest = outboundAt;
      }
    }
    summary.lastAutomatedReplyAt = latest;
  }

  const messages = inboundMessages.slice(0, 20);
  const accountSummaries = [...summaryBySender.values()]
    .sort((a, b) => b.lastInboundAt.getTime() - a.lastInboundAt.getTime())
    .map((summary) => ({
      senderIgId: summary.senderIgId,
      segment: summary.segment,
      inboundCount: summary.inboundCount,
      lastInboundAt: summary.lastInboundAt.toISOString(),
      lastInboundText: summary.lastInboundText,
      lastAutomatedReplyAt: summary.lastAutomatedReplyAt?.toISOString() ?? null
    }));

  return {
    connection: toPublicConnection(connection),
    policies: policies.map((policy) => ({
      segment: policy.segment,
      autoSend: policy.autoSend,
      requireHumanApproval: policy.requireHumanApproval,
      template: policy.template
    })),
    contacts: contacts.map((contact) => ({
      senderIgId: contact.senderIgId,
      segment: contact.segment
    })),
    messages: messages.map((message) => ({
      id: message.id,
      senderIgId: message.senderIgId,
      segment: segmentBySender.get(message.senderIgId) ?? ContactSegment.STRANGER,
      text: message.text ?? "",
      intent: message.intent,
      confidence: message.confidence,
      suggestedReply: message.suggestedReply,
      needsHumanApproval: message.needsHumanApproval,
      receivedAt: message.receivedAt.toISOString()
    })),
    accountSummaries
  };
}

export async function resolveOutboundSenderId(
  prisma: PrismaClient,
  env: Env
): Promise<string> {
  const connection = await prisma.instagramConnection.findFirst({
    where: { status: "CONNECTED" },
    orderBy: { updatedAt: "desc" }
  });

  return (
    connection?.igBusinessAccountId?.trim() ||
    env.metaIgBusinessAccountId.trim() ||
    "ig_business_account"
  );
}
