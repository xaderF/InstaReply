import { PrismaClient } from "@prisma/client";
import { FastifyInstance } from "fastify";
import { ZodTypeProvider } from "fastify-type-provider-zod";
import {
  contactListQuerySchema,
  contactListResponseSchema,
  conversationListQuerySchema,
  conversationListResponseSchema,
  conversationSummarySchema,
  idParamsSchema
} from "../http/schemas";
import { listContacts } from "../services/contacts";
import { getConversation, listConversations } from "../services/conversations";

type ConversationRouteDeps = {
  prisma: PrismaClient;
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
}
