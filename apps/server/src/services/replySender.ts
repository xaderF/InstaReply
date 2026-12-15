import { metrics } from "../observability/metrics";
import {
  DraftSource,
  DraftStatus,
  MessageDirection,
  PrismaClient,
  ReplyDraft
} from "@prisma/client";
import { FastifyBaseLogger } from "fastify";
import { Env } from "../config/env";
import { ConflictError, NotFoundError, UpstreamError, WindowClosedError } from "../http/errors";
import { toErrorMessage } from "../utils/errors";
import { resolveOutboundSenderId } from "./consoleState";
import { events } from "./events";
import { IgService } from "./ig";

/**
 * The only code that sends replies to Instagram. Used by the webhook worker (auto mode) and the
 * console's send/approve actions (manual mode).
 */

export type ReplySenderDeps = {
  prisma: PrismaClient;
  ig: IgService;
  env: Env;
  logger: FastifyBaseLogger;
};

export type SendMode = "auto" | "manual";

/** Meta allows a standard reply only within 24 hours of the customer's message. */
export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Drafts in these states may be sent: waiting for a decision, or a failed send being retried. */
export const SENDABLE_STATUSES: DraftStatus[] = [DraftStatus.PENDING, DraftStatus.FAILED];

/** A send that has been in progress this long is assumed to have died with the process. */
export const STUCK_SEND_MS = 5 * 60 * 1000;

export function replyWindowExpiresAt(inboundReceivedAt: Date): Date {
  return new Date(inboundReceivedAt.getTime() + REPLY_WINDOW_MS);
}

export async function sendDraft(
  deps: ReplySenderDeps,
  draftId: string,
  opts: { mode: SendMode; text?: string; now?: Date }
): Promise<{ draft: ReplyDraft; outboundMessageId: string }> {
  const now = opts.now ?? new Date();
  const isAuto = opts.mode === "auto";

  // 1. Claim the draft with one conditional update. If two requests race (two tabs, a double
  //    click, a retried job), only one sees count === 1; the other gets a 409 and sends nothing.
  const claimed = await deps.prisma.replyDraft.updateMany({
    where: { id: draftId, status: { in: SENDABLE_STATUSES } },
    data: { status: DraftStatus.SENDING }
  });

  if (claimed.count === 0) await throwDraftUnavailable(deps.prisma, draftId);

  const draft = await deps.prisma.replyDraft.findUniqueOrThrow({
    where: { id: draftId },
    include: { message: true }
  });
  const text = opts.text?.trim() || draft.text;
  const finalText = text !== draft.text ? text : null;

  // 2. Manual sends can happen hours later; auto sends happen right after the message arrives.
  if (!isAuto && now.getTime() > replyWindowExpiresAt(draft.message.receivedAt).getTime()) {
    await deps.prisma.replyDraft.update({
      where: { id: draftId },
      data: { status: DraftStatus.EXPIRED, decidedAt: now }
    });
    events.emit("draft.updated", { draftId, status: DraftStatus.EXPIRED });
    throw new WindowClosedError();
  }

  // 3. Send.
  let send: Awaited<ReturnType<IgService["sendMessage"]>>;
  const timer = metrics.instagramSendDuration.startTimer();
  try {
    send = await deps.ig.sendMessage(draft.message.senderIgId, text);
    timer();
    metrics.replies.inc({ mode: opts.mode, result: "sent" });
  } catch (error) {
    metrics.replies.inc({ mode: opts.mode, result: "failed" });
    deps.logger.error({ error, draftId, mode: opts.mode }, "Reply send failed");
    await deps.prisma.$transaction([
      deps.prisma.replyDraft.update({
        where: { id: draftId },
        data: { status: DraftStatus.FAILED, finalText }
      }),
      deps.prisma.deliveryLog.create({
        data: {
          messageId: draft.messageId,
          status: isAuto ? "ERROR" : "ERROR_MANUAL",
          error: toErrorMessage(error)
        }
      })
    ]);
    events.emit("draft.updated", { draftId, status: DraftStatus.FAILED });
    throw new UpstreamError("Instagram didn't accept the message. Check the logs for details.");
  }

  // 4. Record it. Upsert, not create: Meta echoes our own message back through the webhook,
  //    and the echo can be stored before this runs.
  const senderIgId = await resolveOutboundSenderId(deps.prisma, deps.env);
  const outbound = await deps.prisma.message.upsert({
    where: { igMessageId: send.messageId },
    update: {},
    create: {
      igMessageId: send.messageId,
      threadId: draft.threadId,
      senderIgId,
      direction: MessageDirection.OUT,
      text,
      receivedAt: now
    }
  });

  const [, updated] = await deps.prisma.$transaction([
    deps.prisma.deliveryLog.create({
      data: {
        messageId: outbound.id,
        status: isAuto ? "SENT" : "SENT_MANUAL",
        latencyMs: send.latencyMs
      }
    }),
    deps.prisma.replyDraft.update({
      where: { id: draftId },
      data: {
        status: isAuto ? DraftStatus.AUTO_SENT : DraftStatus.SENT,
        finalText,
        sentMessageId: outbound.id,
        decidedAt: now
      }
    })
  ]);

  events.emit("draft.updated", { draftId, status: updated.status });
  return { draft: updated, outboundMessageId: outbound.id };
}

/** Call after a conditional update matched nothing: explains whether the draft is missing or decided. */
export async function throwDraftUnavailable(prisma: PrismaClient, draftId: string): Promise<never> {
  const existing = await prisma.replyDraft.findUnique({ where: { id: draftId } });
  if (!existing) throw new NotFoundError("Draft not found");
  throw new ConflictError(`Draft was already handled (${existing.status.toLowerCase()})`);
}

/**
 * Returns the draft to send for a manual reply to an inbound message, creating a MANUAL draft
 * when the message has none (e.g. messages from before drafts existed).
 */
export async function draftForManualReply(
  prisma: PrismaClient,
  messageId: string,
  text: string
): Promise<ReplyDraft> {
  const inbound = await prisma.message.findUnique({
    where: { id: messageId },
    include: { draft: true }
  });

  if (!inbound || inbound.direction !== MessageDirection.IN) {
    throw new NotFoundError("Inbound message not found");
  }

  if (inbound.draft) {
    if (!SENDABLE_STATUSES.includes(inbound.draft.status)) {
      throw new ConflictError(
        `This message was already handled (${inbound.draft.status.toLowerCase()})`
      );
    }
    return inbound.draft;
  }

  return prisma.replyDraft.create({
    data: {
      messageId: inbound.id,
      threadId: inbound.threadId,
      text,
      source: DraftSource.MANUAL,
      intent: inbound.intent ?? "unknown",
      confidence: inbound.confidence ?? 1
    }
  });
}

/**
 * If the process stops between claiming a draft and recording the result, the draft stays
 * SENDING. Run at startup: anything stuck longer than STUCK_SEND_MS becomes FAILED so it shows
 * up in the inbox for a person to check and retry.
 *
 * Trade-off: if the crash happened after Instagram accepted the message, a retry sends it twice.
 * That needs a crash in a window of a few milliseconds, and the person retrying can see the
 * conversation first. A durable job queue with idempotency keys would remove it.
 */
export async function recoverStuckSends(prisma: PrismaClient, now = new Date()): Promise<number> {
  const result = await prisma.replyDraft.updateMany({
    where: {
      status: DraftStatus.SENDING,
      updatedAt: { lt: new Date(now.getTime() - STUCK_SEND_MS) }
    },
    data: { status: DraftStatus.FAILED }
  });
  return result.count;
}

/**
 * A reply typed in a conversation. It answers the customer's latest message:
 * - if that message's draft is still waiting (or failed), this text is sent in its place, so the
 *   inbox and the conversation never send two answers to the same question;
 * - if the message has no draft yet, a MANUAL draft records the reply;
 * - if it was already answered, the text goes out as a follow-up message with no draft.
 * Meta's 24-hour window applies in every case.
 */
export async function replyInThread(
  deps: ReplySenderDeps,
  threadId: string,
  text: string,
  now = new Date()
): Promise<{ outboundMessageId: string; draftId: string | null }> {
  const latest = await deps.prisma.message.findFirst({
    where: { threadId, direction: MessageDirection.IN },
    orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
    include: { draft: true }
  });
  if (!latest) throw new NotFoundError("Conversation not found");

  if (now.getTime() > replyWindowExpiresAt(latest.receivedAt).getTime()) {
    throw new WindowClosedError();
  }

  if (!latest.draft || SENDABLE_STATUSES.includes(latest.draft.status)) {
    const draft = latest.draft ?? (await draftForManualReply(deps.prisma, latest.id, text));
    const result = await sendDraft(deps, draft.id, { mode: "manual", text, now });
    return { outboundMessageId: result.outboundMessageId, draftId: draft.id };
  }

  let send: Awaited<ReturnType<IgService["sendMessage"]>>;
  try {
    send = await deps.ig.sendMessage(latest.senderIgId, text);
  } catch (error) {
    deps.logger.error({ error, threadId }, "Follow-up send failed");
    await deps.prisma.deliveryLog.create({
      data: { messageId: latest.id, status: "ERROR_MANUAL", error: toErrorMessage(error) }
    });
    throw new UpstreamError("Instagram didn't accept the message. Check the logs for details.");
  }

  const senderIgId = await resolveOutboundSenderId(deps.prisma, deps.env);
  const outbound = await deps.prisma.message.upsert({
    where: { igMessageId: send.messageId },
    update: {},
    create: {
      igMessageId: send.messageId,
      threadId,
      senderIgId,
      direction: MessageDirection.OUT,
      text,
      receivedAt: now
    }
  });
  await deps.prisma.deliveryLog.create({
    data: { messageId: outbound.id, status: "SENT_MANUAL", latencyMs: send.latencyMs }
  });
  events.emit("message.received", {
    messageId: outbound.id,
    threadId,
    direction: MessageDirection.OUT
  });
  return { outboundMessageId: outbound.id, draftId: null };
}
