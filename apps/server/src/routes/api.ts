import { MessageDirection, PrismaClient } from "@prisma/client";
import { FastifyBaseLogger, FastifyInstance } from "fastify";
import { Env } from "../config/env";
import {
  disconnectInstagramConnection,
  toPublicConnection,
  upsertConnectedInstagramConnection
} from "../services/connection";
import { loadConsoleState, resolveOutboundSenderId } from "../services/consoleState";
import { IgService } from "../services/ig";
import { isOauthConfigured } from "../services/metaOauth";
import { isContactSegment } from "../services/policy";
import { toErrorMessage } from "../utils/errors";

type ApiRouteDeps = {
  prisma: PrismaClient;
  ig: IgService;
  env: Env;
  logger: FastifyBaseLogger;
};

/** JSON API used by the console at /app. All routes require a session (see plugins/auth). */
export function registerApiRoutes(app: FastifyInstance, deps: ApiRouteDeps): void {
  app.get("/api/app/state", async (_request, reply) => {
    const state = await loadConsoleState(deps.prisma);
    return reply.send({
      ...state,
      oauth: {
        ready: isOauthConfigured(deps.env),
        startUrl: "/oauth/meta/start",
        configuredRedirect: deps.env.metaAppRedirectUri.trim() || null
      }
    });
  });

  app.post<{
    Body: {
      accessToken?: string;
      igBusinessAccountId?: string;
      pageId?: string;
      pageName?: string;
    };
  }>("/api/app/connection/manual", async (request, reply) => {
    const accessToken = request.body?.accessToken?.trim();
    const igBusinessAccountId = request.body?.igBusinessAccountId?.trim();

    if (!accessToken || !igBusinessAccountId) {
      return reply.code(400).send({ error: "accessToken and igBusinessAccountId are required" });
    }

    const connection = await upsertConnectedInstagramConnection(
      deps.prisma,
      deps.env.tokenEncryptionKey,
      {
        accessToken,
        igBusinessAccountId,
        pageId: request.body?.pageId?.trim() || null,
        pageName: request.body?.pageName?.trim() || null,
        scope: "manual",
        tokenType: "manual"
      }
    );

    return reply.send({ ok: true, connection: toPublicConnection(connection) });
  });

  app.post("/api/app/connection/disconnect", async (_request, reply) => {
    const connection = await disconnectInstagramConnection(deps.prisma);
    return reply.send({ ok: true, connection: toPublicConnection(connection) });
  });

  app.post<{
    Body: {
      senderIgId?: string;
      segment?: string;
    };
  }>("/api/app/contact-segment", async (request, reply) => {
    const senderIgId = request.body?.senderIgId?.trim();
    const segment = request.body?.segment?.trim();

    if (!senderIgId || !segment || !isContactSegment(segment)) {
      return reply.code(400).send({ error: "senderIgId and valid segment are required" });
    }

    const contact = await deps.prisma.contact.upsert({
      where: { senderIgId },
      update: { segment },
      create: {
        senderIgId,
        segment
      }
    });

    return reply.send({ ok: true, contact });
  });

  app.post<{
    Body: {
      segment?: string;
      autoSend?: boolean;
      requireHumanApproval?: boolean;
      template?: string;
    };
  }>("/api/app/policy", async (request, reply) => {
    const segment = request.body?.segment?.trim();

    if (!segment || !isContactSegment(segment)) {
      return reply.code(400).send({ error: "Valid segment is required" });
    }

    const template = request.body?.template?.trim() ?? "";
    const autoSend = Boolean(request.body?.autoSend);
    const requireHumanApproval = Boolean(request.body?.requireHumanApproval);
    const data = {
      autoSend,
      requireHumanApproval,
      template: template.length > 0 ? template : null
    };

    const policy = await deps.prisma.replyPolicy.upsert({
      where: { segment },
      update: data,
      create: { segment, ...data }
    });

    return reply.send({ ok: true, policy });
  });

  app.post<{
    Body: {
      messageId?: string;
      reply?: string;
    };
  }>("/api/app/send", async (request, reply) => {
    const messageId = request.body?.messageId?.trim();
    const replyText = request.body?.reply?.trim();

    if (!messageId || !replyText) {
      return reply.code(400).send({ error: "messageId and reply are required" });
    }

    const inbound = await deps.prisma.message.findUnique({
      where: { id: messageId }
    });

    if (!inbound || inbound.direction !== MessageDirection.IN) {
      return reply.code(404).send({ error: "Inbound message not found" });
    }

    try {
      const send = await deps.ig.sendMessage(inbound.senderIgId, replyText);
      const senderIgId = await resolveOutboundSenderId(deps.prisma, deps.env);

      const outbound = await deps.prisma.message.create({
        data: {
          igMessageId: send.messageId,
          threadId: inbound.threadId,
          senderIgId,
          direction: MessageDirection.OUT,
          text: replyText,
          receivedAt: new Date()
        }
      });

      await deps.prisma.deliveryLog.create({
        data: {
          messageId: outbound.id,
          status: "SENT_MANUAL",
          latencyMs: send.latencyMs
        }
      });

      return reply.send({ ok: true, outbound });
    } catch (error) {
      deps.logger.error({ error, messageId }, "Manual send failed");

      await deps.prisma.deliveryLog.create({
        data: {
          messageId: inbound.id,
          status: "ERROR_MANUAL",
          error: toErrorMessage(error)
        }
      });

      return reply.code(500).send({ error: "Failed to send message" });
    }
  });
}
