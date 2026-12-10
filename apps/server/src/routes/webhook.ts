import { ContactSegment, MessageDirection, Prisma, PrismaClient } from "@prisma/client";
import { FastifyBaseLogger, FastifyInstance } from "fastify";
import { Env } from "../config/env";
import { errorBody } from "../http/errorHandler";
import { InMemoryQueue } from "../queue/inMemoryQueue";
import { IgService } from "../services/ig";
import { LlmService } from "../services/llm";
import { ensurePolicy } from "../services/policy";
import { RulesService } from "../services/rules";
import { ParsedWebhookJob, MetaMessagingEvent, MetaWebhookPayload } from "../types/meta";
import { safeEqual } from "../utils/crypto";
import { toErrorMessage } from "../utils/errors";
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

    const draft = policy.template?.trim()
      ? {
          intent: "general_question" as const,
          confidence: 0.99,
          reply: policy.template.trim(),
          needs_human_approval: false
        }
      : (deps.rules.generateDraft(job.text) ?? (await deps.llm.generateDraft(job.text)));

    await deps.prisma.message.update({
      where: { id: inbound.id },
      data: {
        intent: draft.intent,
        confidence: draft.confidence,
        suggestedReply: draft.reply,
        needsHumanApproval: draft.needs_human_approval
      }
    });

    if (!policy.autoSend) {
      await createSkipLog(
        deps.prisma,
        inbound.id,
        `Policy: auto-send disabled for segment ${contact.segment}`
      );
      return;
    }

    if (policy.requireHumanApproval) {
      await createSkipLog(
        deps.prisma,
        inbound.id,
        `Policy: human approval required for segment ${contact.segment}`
      );
      return;
    }

    if (draft.confidence < 0.6 || draft.needs_human_approval) {
      await createSkipLog(
        deps.prisma,
        inbound.id,
        "Guardrail: low confidence or human approval required"
      );
      return;
    }

    try {
      const send = await deps.ig.sendMessage(job.senderId, draft.reply);

      const outbound = await deps.prisma.message.create({
        data: {
          igMessageId: send.messageId,
          threadId: thread.id,
          senderIgId: deps.env.metaIgBusinessAccountId,
          direction: MessageDirection.OUT,
          text: draft.reply,
          receivedAt: new Date()
        }
      });

      await deps.prisma.deliveryLog.create({
        data: {
          messageId: outbound.id,
          status: "SENT",
          latencyMs: send.latencyMs
        }
      });
    } catch (error) {
      await deps.prisma.deliveryLog.create({
        data: {
          messageId: inbound.id,
          status: "ERROR",
          error: toErrorMessage(error)
        }
      });
    }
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
