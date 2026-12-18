import {
  ContactSegment,
  DraftStatus,
  Message,
  MessageDirection,
  Prisma,
  PrismaClient,
  Thread
} from "@prisma/client";
import { FastifyBaseLogger, FastifyInstance } from "fastify";
import { Env } from "../config/env";
import { errorBody } from "../http/errorHandler";
import { metrics } from "../observability/metrics";
import { IgService } from "../services/ig";
import { LlmService } from "../services/llm";
import { buildHistory } from "../services/conversationContext";
import { generateReply, holdReasonFor } from "../services/drafting";
import { events } from "../services/events";
import { KnowledgeSource } from "../services/knowledge";
import { ensurePolicy } from "../services/policy";
import { ensureContactProfile } from "../services/profiles";
import { SENDABLE_STATUSES, sendDraft } from "../services/replySender";
import { RulesService } from "../services/rules";
import { ParsedWebhookJob, MetaMessagingEvent, MetaWebhookPayload } from "../types/meta";
import { safeEqual } from "../utils/crypto";
import { verifySignature } from "../utils/verifySignature";

/** Where accepted messages go. Resolves once the job is stored (the durable queue). */
export type WebhookQueue = {
  enqueue(job: ParsedWebhookJob): void | Promise<void>;
};

type WebhookRouteDeps = {
  env: Env;
  logger: FastifyBaseLogger;
  queue: WebhookQueue;
};

type WorkerDeps = {
  env: Env;
  logger: FastifyBaseLogger;
  prisma: PrismaClient;
  llm: LlmService;
  rules: RulesService;
  knowledge?: KnowledgeSource;
  ig: IgService;
};

export function registerWebhookRoutes(app: FastifyInstance, deps: WebhookRouteDeps): void {
  // Meta's subscription handshake: when you save the callback URL in the Meta dashboard,
  // Meta sends GET ?hub.mode=subscribe&hub.verify_token=...&hub.challenge=... and expects
  // the challenge echoed back only if the verify token matches META_VERIFY_TOKEN.
  app.get<{
    Querystring: {
      "hub.mode"?: string;
      "hub.verify_token"?: string;
      "hub.challenge"?: string;
    };
  }>("/webhook/instagram", async (request, reply) => {
    const mode = request.query["hub.mode"];
    const token = request.query["hub.verify_token"] ?? "";
    const challenge = request.query["hub.challenge"];

    if (mode === "subscribe" && challenge && safeEqual(token, deps.env.metaVerifyToken)) {
      deps.logger.info("Webhook subscription verified");
      return reply.code(200).type("text/plain").send(challenge);
    }

    deps.logger.warn({ mode }, "Webhook verification rejected");
    return reply.code(403).send(errorBody("forbidden", "Verification failed"));
  });

  app.post<{ Body: MetaWebhookPayload }>(
    "/webhook/instagram",
    {
      config: {
        rawBody: true
      }
    },
    async (request, reply) => {
      const rawSignature = request.headers["x-hub-signature-256"];
      const signature = Array.isArray(rawSignature) ? rawSignature[0] : rawSignature;
      const rawBody = String((request as { rawBody?: string }).rawBody ?? "");

      if (!verifySignature(rawBody, signature, deps.env.appSecret)) {
        metrics.webhookEvents.inc({ result: "invalid_signature" });
        return reply.code(401).send(errorBody("invalid_signature", "Invalid signature"));
      }

      const payload = request.body ?? {};
      const jobs = extractJobs(payload);

      // Acknowledge only once every job is stored. If storing fails, a 503 makes Meta retry the
      // delivery later, and dedupe keys stop the retry from adding jobs twice.
      try {
        for (const job of jobs) {
          await deps.queue.enqueue({ ...job, rawPayload: payload, traceId: request.id });
        }
      } catch (error) {
        metrics.webhookEvents.inc({ result: "unavailable" });
        request.log.error({ error }, "Couldn't queue webhook jobs");
        return reply
          .code(503)
          .send(errorBody("unavailable", "Couldn't accept the event right now; retry later"));
      }

      metrics.webhookEvents.inc({ result: "accepted" });
      metrics.webhookMessages.inc({}, jobs.length);
      request.log.info(
        { queuedJobs: jobs.length, igMessageIds: jobs.map((job) => job.messageId) },
        "Webhook accepted"
      );
      return reply.code(200).send({ ok: true });
    }
  );
}

/**
 * Processes one message. Safe to run more than once for the same message (Meta resends
 * webhooks, and the queue retries failed jobs): each step checks what an earlier run already
 * did and carries on from there instead of skipping or repeating it.
 */
export function createWebhookWorker(baseDeps: WorkerDeps) {
  return async (job: ParsedWebhookJob): Promise<void> => {
    // Every log line from this message (drafting, sending, AI calls) carries its trace ID.
    // (Minimal test loggers have no child(); they just get the plain logger.)
    const logger =
      typeof baseDeps.logger.child === "function"
        ? baseDeps.logger.child({ traceId: job.traceId, igMessageId: job.messageId })
        : baseDeps.logger;
    const deps = { ...baseDeps, logger };
    const receivedAt = Number.isFinite(job.timestamp) ? new Date(job.timestamp) : new Date();

    await onceMoreIfRaced(() =>
      deps.prisma.rawEvent.upsert({
        where: { igMessageId: job.messageId },
        update: {},
        create: {
          igMessageId: job.messageId,
          payload: job.rawPayload as Prisma.InputJsonValue,
          receivedAt
        }
      })
    );

    const stored = await storeMessage(deps, job, receivedAt);
    if (!stored) return;
    const { inbound, thread } = stored;

    if (!job.text.trim()) {
      await createSkipLog(deps.prisma, inbound.id, "Guardrail: empty message text");
      return;
    }

    if (job.isFromSelfOrSystem) {
      await createSkipLog(deps.prisma, inbound.id, "Guardrail: self/system message");
      return;
    }

    const contact = await onceMoreIfRaced(() =>
      deps.prisma.contact.upsert({
        where: { senderIgId: job.senderId },
        update: {},
        create: {
          senderIgId: job.senderId,
          segment: ContactSegment.STRANGER
        }
      })
    );

    const policy = await ensurePolicy(deps.prisma, contact.segment);
    const generated = await generateReply(deps, policy, {
      text: job.text,
      segment: contact.segment,
      loadHistory: () => buildHistory(deps.prisma, inbound)
    });
    const holdReason = holdReasonFor(policy, generated);

    // One transaction, so a crash can't leave the thread's older drafts superseded without the
    // new one, or the message's columns updated without its draft.
    // If another worker drafted this message meanwhile, the unique messageId on drafts fails
    // the insert and the whole transaction (its supersede included) rolls back.
    const draft = await deps.prisma
      .$transaction(async (tx) => {
        // Legacy columns, still read by the console's state endpoint.
        await tx.message.update({
          where: { id: inbound.id },
          data: {
            intent: generated.intent,
            confidence: generated.confidence,
            suggestedReply: generated.reply,
            needsHumanApproval: generated.needs_human_approval
          }
        });
        // A newer customer message makes older unsent drafts in the thread out of date. This also
        // means a pending draft is always for the newest message, so its 24-hour window is simple.
        await tx.replyDraft.updateMany({
          where: { threadId: thread.id, status: { in: SENDABLE_STATUSES } },
          data: { status: DraftStatus.SUPERSEDED, decidedAt: new Date() }
        });
        return tx.replyDraft.create({
          data: {
            messageId: inbound.id,
            threadId: thread.id,
            text: generated.reply,
            source: generated.source,
            ruleId: generated.rule?.id ?? null,
            intent: generated.intent,
            confidence: generated.confidence,
            status: DraftStatus.PENDING,
            holdReason
          }
        });
      })
      .catch((error: unknown) => {
        if (isUniqueConflict(error)) return null;
        throw error;
      });
    if (!draft) {
      deps.logger.info({ igMessageId: job.messageId }, "Duplicate message skipped");
      return;
    }
    events.emit("draft.created", { draftId: draft.id, threadId: thread.id, status: draft.status });
    metrics.drafts.inc({ source: draft.source, decision: holdReason ? "held" : "auto_send" });
    if (generated.rule) await deps.rules.recordMatch(generated.rule.id);

    deps.logger.info(
      { draftId: draft.id, source: draft.source, holdReason },
      holdReason ? "Reply drafted and held for approval" : "Reply drafted; sending automatically"
    );
    if (!holdReason) await autoSend(deps, draft.id);

    // After the reply, so a slow profile lookup never delays it.
    await ensureContactProfile(deps, contact);
  };
}

async function autoSend(deps: WorkerDeps, draftId: string): Promise<void> {
  try {
    await sendDraft(deps, draftId, { mode: "auto" });
    deps.logger.info({ draftId }, "Reply sent automatically");
  } catch (error) {
    // sendDraft already marked the draft FAILED and logged the attempt; it shows in the inbox.
    deps.logger.error({ error, draftId }, "Auto-send failed");
  }
}

/**
 * Saves the message, or finds the copy an earlier run saved. Returns null when there's
 * nothing left to do for it.
 */
async function storeMessage(
  deps: WorkerDeps,
  job: ParsedWebhookJob,
  receivedAt: Date
): Promise<{ inbound: Message; thread: Thread } | null> {
  const existing = await deps.prisma.message.findUnique({
    where: { igMessageId: job.messageId },
    include: { draft: true, thread: true, deliveryLogs: { select: { status: true } } }
  });

  if (existing) {
    const { draft, thread, deliveryLogs, ...inbound } = existing;
    if (draft) {
      // An earlier run drafted a reply that was allowed to go out, then stopped before sending.
      if (draft.status === DraftStatus.PENDING && !draft.holdReason) {
        deps.logger.warn({ draftId: draft.id }, "Resuming an interrupted automatic send");
        await autoSend(deps, draft.id);
      } else {
        deps.logger.info({ igMessageId: job.messageId }, "Duplicate message skipped");
      }
      return null;
    }
    const skipped = deliveryLogs.some((log) => log.status === "SKIPPED");
    if (
      skipped ||
      inbound.direction !== MessageDirection.IN ||
      !(await isLatestInbound(deps, inbound))
    ) {
      deps.logger.info({ igMessageId: job.messageId }, "Duplicate message skipped");
      return null;
    }
    // Saved, but an earlier run stopped before drafting a reply: carry on from here.
    deps.logger.warn({ igMessageId: job.messageId }, "Resuming a message that was never drafted");
    return { inbound, thread };
  }

  const thread = await onceMoreIfRaced(() =>
    deps.prisma.thread.upsert({
      where: { igThreadId: job.threadId },
      update: {},
      create: { igThreadId: job.threadId }
    })
  );

  let inbound: Message;
  try {
    inbound = await deps.prisma.message.create({
      data: {
        igMessageId: job.messageId,
        threadId: thread.id,
        senderIgId: job.senderId,
        // Echoes are messages the business sent (e.g. from the Instagram app), not the customer's.
        direction: job.isEcho ? MessageDirection.OUT : MessageDirection.IN,
        text: job.text,
        receivedAt
      }
    });
  } catch (error) {
    // Another worker saved the same message a moment ago; it handles the rest.
    if (isUniqueConflict(error)) {
      deps.logger.info({ igMessageId: job.messageId }, "Duplicate message skipped");
      return null;
    }
    throw error;
  }
  events.emit("message.received", {
    messageId: inbound.id,
    threadId: thread.id,
    direction: inbound.direction
  });
  return { inbound, thread };
}

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * Two workers upserting the same new row at once: one insert wins and the other fails with a
 * unique conflict. Running the upsert again then finds the row the winner created.
 */
async function onceMoreIfRaced<T>(upsert: () => Promise<T>): Promise<T> {
  try {
    return await upsert();
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    return upsert();
  }
}

/** Only the thread's newest customer message is worth drafting a reply to. */
async function isLatestInbound(deps: WorkerDeps, message: Message): Promise<boolean> {
  const newer = await deps.prisma.message.findFirst({
    where: {
      threadId: message.threadId,
      direction: MessageDirection.IN,
      receivedAt: { gt: message.receivedAt }
    },
    select: { id: true }
  });
  return !newer;
}

async function createSkipLog(
  prisma: PrismaClient,
  messageId: string,
  reason: string
): Promise<void> {
  await prisma.deliveryLog.create({
    data: {
      messageId,
      status: "SKIPPED",
      error: reason
    }
  });
}

function extractJobs(payload: MetaWebhookPayload): Omit<ParsedWebhookJob, "rawPayload">[] {
  const jobs: Omit<ParsedWebhookJob, "rawPayload">[] = [];

  for (const entry of payload.entry ?? []) {
    for (const event of entry.messaging ?? []) {
      const job = eventToJob(entry.id ?? "unknown_thread", event);
      if (job) {
        jobs.push(job);
      }
    }
  }

  return jobs;
}

function eventToJob(
  entryId: string,
  event: MetaMessagingEvent
): Omit<ParsedWebhookJob, "rawPayload"> | null {
  const messageId = event.message?.mid;
  const senderId = event.sender?.id;

  if (!messageId || !senderId) {
    return null;
  }

  const isEcho = Boolean(event.message?.is_echo);

  return {
    messageId,
    senderId,
    text: event.message?.text ?? "",
    timestamp: event.timestamp ?? Date.now(),
    threadId: event.conversation?.id ?? `${entryId}_${senderId}`,
    isEcho,
    isFromSelfOrSystem: isEcho || event.sender?.id === event.recipient?.id
  };
}
