import {
  ContactSegment,
  DraftStatus,
  MessageDirection,
  Prisma,
  PrismaClient
} from "@prisma/client";
import { FastifyBaseLogger, FastifyInstance } from "fastify";
import { Env } from "../config/env";
import { errorBody } from "../http/errorHandler";
import { InMemoryQueue } from "../queue/inMemoryQueue";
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

type WebhookRouteDeps = {
  env: Env;
  logger: FastifyBaseLogger;
  queue: InMemoryQueue<ParsedWebhookJob>;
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
        return reply.code(401).send(errorBody("invalid_signature", "Invalid signature"));
      }

      const payload = request.body ?? {};
      const jobs = extractJobs(payload);

      for (const job of jobs) {
        deps.queue.enqueue({
          ...job,
          rawPayload: payload
        });
      }

      deps.logger.info({ queuedJobs: jobs.length }, "Webhook accepted");
      return reply.code(200).send({ ok: true });
    }
  );
}

export function createWebhookWorker(deps: WorkerDeps) {
  return async (job: ParsedWebhookJob): Promise<void> => {
    const receivedAt = Number.isFinite(job.timestamp) ? new Date(job.timestamp) : new Date();

    await deps.prisma.rawEvent.upsert({
      where: { igMessageId: job.messageId },
      update: {},
      create: {
        igMessageId: job.messageId,
        payload: job.rawPayload as Prisma.InputJsonValue,
        receivedAt
      }
    });

    const existing = await deps.prisma.message.findUnique({
      where: { igMessageId: job.messageId }
    });

    if (existing) {
      deps.logger.info({ igMessageId: job.messageId }, "Duplicate message skipped");
      return;
    }

    const thread = await deps.prisma.thread.upsert({
      where: { igThreadId: job.threadId },
      update: {},
      create: { igThreadId: job.threadId }
    });

    const inbound = await deps.prisma.message.create({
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
    events.emit("message.received", {
      messageId: inbound.id,
      threadId: thread.id,
      direction: inbound.direction
    });

    if (!job.text.trim()) {
      await createSkipLog(deps.prisma, inbound.id, "Guardrail: empty message text");
      return;
    }

    if (job.isFromSelfOrSystem) {
      await createSkipLog(deps.prisma, inbound.id, "Guardrail: self/system message");
      return;
    }

    const contact = await deps.prisma.contact.upsert({
      where: { senderIgId: job.senderId },
      update: {},
      create: {
        senderIgId: job.senderId,
        segment: ContactSegment.STRANGER
      }
    });

    const policy = await ensurePolicy(deps.prisma, contact.segment);
    const generated = await generateReply(deps, policy, {
      text: job.text,
      segment: contact.segment,
      loadHistory: () => buildHistory(deps.prisma, inbound)
    });
    const holdReason = holdReasonFor(policy, generated);

    // Legacy columns, still read by the console's state endpoint until the inbox replaces it.
    await deps.prisma.message.update({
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
    await deps.prisma.replyDraft.updateMany({
      where: { threadId: thread.id, status: { in: SENDABLE_STATUSES } },
      data: { status: DraftStatus.SUPERSEDED, decidedAt: new Date() }
    });

    const draft = await deps.prisma.replyDraft.create({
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
    events.emit("draft.created", { draftId: draft.id, threadId: thread.id, status: draft.status });
    if (generated.rule) await deps.rules.recordMatch(generated.rule.id);

    if (holdReason) {
      deps.logger.info({ draftId: draft.id, holdReason }, "Draft held for approval");
    } else {
      try {
        await sendDraft(deps, draft.id, { mode: "auto" });
      } catch (error) {
        // sendDraft already marked the draft FAILED and logged the attempt; it shows in the inbox.
        deps.logger.error({ error, draftId: draft.id }, "Auto-send failed");
      }
    }

    // After the reply, so a slow profile lookup never delays it.
    await ensureContactProfile(deps, contact);
  };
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
