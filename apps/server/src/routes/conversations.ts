import { PrismaClient } from "@prisma/client";
import { FastifyBaseLogger, FastifyInstance } from "fastify";
import { Env } from "../config/env";
import { ZodTypeProvider } from "fastify-type-provider-zod";
import {
  contactListQuerySchema,
  contactListResponseSchema,
  conversationListQuerySchema,
  conversationListResponseSchema,
  conversationReplyBodySchema,
  conversationReplyResponseSchema,
  conversationSummarySchema,
  idParamsSchema
} from "../http/schemas";
import { listContacts } from "../services/contacts";
import { getConversation, listConversations } from "../services/conversations";
import { IgService } from "../services/ig";
import { replyInThread } from "../services/replySender";

type ConversationRouteDeps = {
  prisma: PrismaClient;
  ig: IgService;
  env: Env;
  logger: FastifyBaseLogger;
};

/** Contacts and conversations: who has messaged, and each thread's latest state. */
export function registerConversationRoutes(
  fastify: FastifyInstance,
  deps: ConversationRouteDeps
): void {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/contacts",
    {
      schema: {
        tags: ["contacts"],
        summary: "List contacts (search, segment filter, cursor-paginated)",
        querystring: contactListQuerySchema,
        response: { 200: contactListResponseSchema }
      }
    },
    async (request) => listContacts(deps.prisma, request.query)
  );

  app.get(
    "/api/conversations",
    {
      schema: {
        tags: ["conversations"],
        summary: "List conversations, most recent activity first (cursor-paginated)",
        querystring: conversationListQuerySchema,
        response: { 200: conversationListResponseSchema }
      }
    },
    async (request) => listConversations(deps.prisma, request.query)
  );

  app.get(
    "/api/conversations/:id",
    {
      schema: {
        tags: ["conversations"],
        summary: "One conversation's summary",
        params: idParamsSchema,
        response: { 200: conversationSummarySchema }
      }
    },
    async (request) => getConversation(deps.prisma, request.params.id)
  );

  app.post(
    "/api/conversations/:id/reply",
    {
      schema: {
        tags: ["conversations"],
        summary: "Send a reply in a conversation",
        description:
          "Answers the customer's latest message. If its draft is still waiting for review, " +
          "this text is sent instead of the draft. 422 once Meta's 24-hour window has closed.",
        params: idParamsSchema,
        body: conversationReplyBodySchema,
        response: { 200: conversationReplyResponseSchema }
      }
    },
    async (request) => {
      const result = await replyInThread(deps, request.params.id, request.body.text);
      return { ok: true as const, ...result };
    }
  );
}
