import { DraftStatus, Message, PrismaClient, ReplyDraft } from "@prisma/client";
import { NotFoundError, ValidationError } from "../http/errors";
import type {
  DraftCounts,
  DraftListQuery,
  DraftListResponse,
  DraftView,
  MessageView
} from "../http/schemas";
import { buildHistory } from "./conversationContext";
import { DraftingDeps, generateReply, holdReasonFor } from "./drafting";
import { events } from "./events";
import { ensurePolicy } from "./policy";
import {
  REPLY_WINDOW_MS,
  replyWindowExpiresAt,
  SENDABLE_STATUSES,
  throwDraftUnavailable
} from "./replySender";

/** Queries and state changes behind the inbox endpoints (routes/drafts.ts). */

type DraftWithMessage = ReplyDraft & {
  message: Message;
  rule?: { id: string; name: string } | null;
};

const DRAFT_INCLUDE = { message: true, rule: { select: { id: true, name: true } } } as const;

// ---- cursor pagination ----
// Pages are ordered newest first by (createdAt, id). The id breaks ties, so two drafts created
// in the same millisecond are never skipped or repeated between pages.

export function encodeCursor(draft: Pick<ReplyDraft, "createdAt" | "id">): string {
  return Buffer.from(`${draft.createdAt.toISOString()}|${draft.id}`).toString("base64url");
}

export function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  const [iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const createdAt = new Date(iso ?? "");
  if (!id || Number.isNaN(createdAt.getTime())) {
    throw new ValidationError("Invalid cursor");
  }
  return { createdAt, id };
}

// ---- views ----

export async function toDraftViews(
  prisma: PrismaClient,
  drafts: DraftWithMessage[]
): Promise<DraftView[]> {
  const senders = [...new Set(drafts.map((draft) => draft.message.senderIgId))];
  const contacts = await prisma.contact.findMany({ where: { senderIgId: { in: senders } } });
  const contactBySender = new Map(contacts.map((c) => [c.senderIgId, c]));

  return drafts.map((draft) => ({
    id: draft.id,
    status: draft.status,
    text: draft.text,
    finalText: draft.finalText,
    source: draft.source,
    intent: draft.intent,
    confidence: draft.confidence,
    holdReason: draft.holdReason,
    rejectReason: draft.rejectReason,
    createdAt: draft.createdAt.toISOString(),
    decidedAt: draft.decidedAt?.toISOString() ?? null,
    expiresAt: replyWindowExpiresAt(draft.message.receivedAt).toISOString(),
    threadId: draft.threadId,
    rule: draft.rule ?? null,
    customer: {
      igId: draft.message.senderIgId,
      segment: contactBySender.get(draft.message.senderIgId)?.segment ?? "STRANGER",
      username: contactBySender.get(draft.message.senderIgId)?.username ?? null,
      profilePicUrl: contactBySender.get(draft.message.senderIgId)?.profilePicUrl ?? null
    },
    message: {
      id: draft.message.id,
      text: draft.message.text ?? "",
      receivedAt: draft.message.receivedAt.toISOString()
    }
  }));
}

async function getDraftView(prisma: PrismaClient, id: string): Promise<DraftView> {
  const draft = await prisma.replyDraft.findUnique({ where: { id }, include: DRAFT_INCLUDE });
  if (!draft) throw new NotFoundError("Draft not found");
  const [view] = await toDraftViews(prisma, [draft]);
  return view;
}

// ---- queries ----

/**
 * Marks drafts whose 24-hour reply window has closed as EXPIRED. Runs before the inbox reads,
 * so no scheduler is needed; the (status, createdAt) index keeps it cheap.
 */
export async function expireStaleDrafts(prisma: PrismaClient, now = new Date()): Promise<number> {
  const result = await prisma.replyDraft.updateMany({
    where: {
      status: { in: SENDABLE_STATUSES },
      message: { receivedAt: { lt: new Date(now.getTime() - REPLY_WINDOW_MS) } }
    },
    data: { status: DraftStatus.EXPIRED, decidedAt: now }
  });
  return result.count;
}

export async function listDrafts(
  prisma: PrismaClient,
  query: DraftListQuery,
  now = new Date()
): Promise<DraftListResponse> {
  await expireStaleDrafts(prisma, now);

  const after = query.cursor ? decodeCursor(query.cursor) : null;
  const drafts = await prisma.replyDraft.findMany({
    where: {
      ...(query.status ? { status: query.status } : {}),
      ...(query.threadId ? { threadId: query.threadId } : {}),
      ...(after
        ? {
            OR: [
              { createdAt: { lt: after.createdAt } },
              { createdAt: after.createdAt, id: { lt: after.id } }
            ]
          }
        : {})
    },
    include: DRAFT_INCLUDE,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    // One extra row tells us whether there is another page.
    take: query.limit + 1
  });

  const page = drafts.slice(0, query.limit);
  const hasMore = drafts.length > query.limit;
  return {
    items: await toDraftViews(prisma, page),
    nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null
  };
}

export async function countDrafts(prisma: PrismaClient, now = new Date()): Promise<DraftCounts> {
  await expireStaleDrafts(prisma, now);
  const [pending, failed] = await Promise.all([
    prisma.replyDraft.count({ where: { status: DraftStatus.PENDING } }),
    prisma.replyDraft.count({ where: { status: DraftStatus.FAILED } })
  ]);
  return { pending, failed };
}

export async function listThreadMessages(
  prisma: PrismaClient,
  threadId: string,
  limit: number
): Promise<MessageView[]> {
  const thread = await prisma.thread.findUnique({ where: { id: threadId } });
  if (!thread) throw new NotFoundError("Thread not found");

  // Newest `limit` messages, returned oldest first so they read top to bottom.
  const messages = await prisma.message.findMany({
    where: { threadId },
    orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
    take: limit
  });

  return messages.reverse().map((message) => ({
    id: message.id,
    direction: message.direction,
    senderIgId: message.senderIgId,
    text: message.text ?? "",
    receivedAt: message.receivedAt.toISOString()
  }));
}

// ---- state changes ----
// Each uses a conditional update on the status, like replySender's claim, so it can't overwrite
// a draft that was sent or rejected a moment earlier in another tab.

export async function rejectDraft(
  prisma: PrismaClient,
  id: string,
  reason: string | undefined,
  now = new Date()
): Promise<DraftView> {
  const result = await prisma.replyDraft.updateMany({
    where: { id, status: { in: SENDABLE_STATUSES } },
    data: { status: DraftStatus.REJECTED, rejectReason: reason || null, decidedAt: now }
  });
  if (result.count === 0) await throwDraftUnavailable(prisma, id);
  events.emit("draft.updated", { draftId: id, status: DraftStatus.REJECTED });
  return getDraftView(prisma, id);
}

export async function regenerateDraft(
  prisma: PrismaClient,
  deps: DraftingDeps,
  id: string
): Promise<DraftView> {
  const draft = await prisma.replyDraft.findUnique({ where: { id }, include: { message: true } });
  if (!draft) throw new NotFoundError("Draft not found");
  if (!SENDABLE_STATUSES.includes(draft.status)) await throwDraftUnavailable(prisma, id);

  const contact = await prisma.contact.findUnique({
    where: { senderIgId: draft.message.senderIgId }
  });
  const segment = contact?.segment ?? "STRANGER";
  const policy = await ensurePolicy(prisma, segment);
  const generated = await generateReply(deps, policy, {
    text: draft.message.text ?? "",
    segment,
    loadHistory: () => buildHistory(prisma, draft.message)
  });

  // Generating can take seconds; only save if nobody sent or rejected the draft meanwhile.
  const result = await prisma.replyDraft.updateMany({
    where: { id, status: { in: SENDABLE_STATUSES } },
    data: {
      text: generated.reply,
      source: generated.source,
      ruleId: generated.rule?.id ?? null,
      intent: generated.intent,
      confidence: generated.confidence,
      finalText: null,
      status: DraftStatus.PENDING,
      holdReason: holdReasonFor(policy, generated) ?? draft.holdReason
    }
  });
  if (result.count === 0) await throwDraftUnavailable(prisma, id);
  if (generated.rule) await deps.rules.recordMatch(generated.rule.id);
  events.emit("draft.updated", { draftId: id, status: DraftStatus.PENDING });
  return getDraftView(prisma, id);
}

export { getDraftView };
