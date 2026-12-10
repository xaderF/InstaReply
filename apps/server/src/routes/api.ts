import { MessageDirection, PrismaClient } from "@prisma/client";
import { FastifyBaseLogger, FastifyInstance } from "fastify";
import { ZodTypeProvider } from "fastify-type-provider-zod";
import { Env } from "../config/env";
import { NotFoundError, UpstreamError } from "../http/errors";
import {
  connectionResponseSchema,
  consoleStateSchema,
  contactResponseSchema,
  contactSegmentBodySchema,
  manualConnectionBodySchema,
  policyBodySchema,
  policyResponseSchema,
  sendBodySchema,
  sendResponseSchema
} from "../http/schemas";
import {
  disconnectInstagramConnection,
  toConnectionView,
  upsertConnectedInstagramConnection
} from "../services/connection";
import { loadConsoleState, resolveOutboundSenderId } from "../services/consoleState";
import { IgService } from "../services/ig";
import { isOauthConfigured } from "../services/metaOauth";
import { toErrorMessage } from "../utils/errors";

type ApiRouteDeps = {
  prisma: PrismaClient;
  ig: IgService;
  env: Env;
  logger: FastifyBaseLogger;
};

/**
 * JSON API used by the console at /app. All routes require a session (see plugins/auth).
 * Bodies are validated and responses filtered by the schemas in http/schemas.ts; errors are
 * thrown as AppErrors and shaped by http/errorHandler.ts.
 */
export function registerApiRoutes(fastify: FastifyInstance, deps: ApiRouteDeps): void {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/app/state",
    { schema: { response: { 200: consoleStateSchema } } },
    async () => {
      const state = await loadConsoleState(deps.prisma);
      return {
        ...state,
        oauth: {
          ready: isOauthConfigured(deps.env),
          startUrl: "/oauth/meta/start",
          configuredRedirect: deps.env.metaAppRedirectUri.trim() || null
        }
      };
    }
  );

  app.post(
    "/api/app/connection/manual",
    { schema: { body: manualConnectionBodySchema, response: { 200: connectionResponseSchema } } },
    async (request) => {
      const { accessToken, igBusinessAccountId, pageId, pageName } = request.body;
      const connection = await upsertConnectedInstagramConnection(
        deps.prisma,
        deps.env.tokenEncryptionKey,
        {
          accessToken,
          igBusinessAccountId,
          pageId: pageId || null,
          pageName: pageName || null,
          scope: "manual",
          tokenType: "manual"
        }
      );

      return { ok: true as const, connection: toConnectionView(connection) };
    }
  );

  app.post(
    "/api/app/connection/disconnect",
    { schema: { response: { 200: connectionResponseSchema } } },
    async () => {
      const connection = await disconnectInstagramConnection(deps.prisma);
      return { ok: true as const, connection: toConnectionView(connection) };
    }
  );

  app.post(
    "/api/app/contact-segment",
    { schema: { body: contactSegmentBodySchema, response: { 200: contactResponseSchema } } },
    async (request) => {
      const { senderIgId, segment } = request.body;
      const contact = await deps.prisma.contact.upsert({
        where: { senderIgId },
        update: { segment },
        create: { senderIgId, segment }
      });

      return { ok: true as const, contact };
    }
  );

  app.post(
    "/api/app/policy",
    { schema: { body: policyBodySchema, response: { 200: policyResponseSchema } } },
    async (request) => {
      const { segment, autoSend, requireHumanApproval, template } = request.body;
      const data = { autoSend, requireHumanApproval, template };
      const policy = await deps.prisma.replyPolicy.upsert({
        where: { segment },
        update: data,
        create: { segment, ...data }
      });

      return { ok: true as const, policy };
    }
  );

  app.post(
    "/api/app/send",
    { schema: { body: sendBodySchema, response: { 200: sendResponseSchema } } },
    async (request) => {
      const { messageId, reply: replyText } = request.body;
      const inbound = await deps.prisma.message.findUnique({ where: { id: messageId } });

      if (!inbound || inbound.direction !== MessageDirection.IN) {
        throw new NotFoundError("Inbound message not found");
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
          data: { messageId: outbound.id, status: "SENT_MANUAL", latencyMs: send.latencyMs }
        });

        return {
          ok: true as const,
          outbound: {
            id: outbound.id,
            text: outbound.text,
            receivedAt: outbound.receivedAt.toISOString()
          }
        };
      } catch (error) {
        deps.logger.error({ error, messageId }, "Manual send failed");
        await deps.prisma.deliveryLog.create({
          data: { messageId: inbound.id, status: "ERROR_MANUAL", error: toErrorMessage(error) }
        });
        throw new UpstreamError("Instagram didn't accept the message. Check the logs for details.");
      }
    }
  );
}
