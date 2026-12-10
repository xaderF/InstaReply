import { PrismaClient } from "@prisma/client";
import { FastifyBaseLogger, FastifyInstance } from "fastify";
import { ZodTypeProvider } from "fastify-type-provider-zod";
import { Env } from "../config/env";
import {
  approveDraftBodySchema,
  draftCountsSchema,
  draftIdParamsSchema,
  draftListQuerySchema,
  draftListResponseSchema,
  draftViewSchema,
  rejectDraftBodySchema,
  threadMessagesQuerySchema,
  threadMessagesResponseSchema
} from "../http/schemas";
import {
  countDrafts,
  getDraftView,
  listDrafts,
  listThreadMessages,
  regenerateDraft,
  rejectDraft
} from "../services/drafts";
import { IgService } from "../services/ig";
import { LlmService } from "../services/llm";
import { sendDraft } from "../services/replySender";
import { RulesService } from "../services/rules";

type DraftRouteDeps = {
  prisma: PrismaClient;
  ig: IgService;
  env: Env;
  logger: FastifyBaseLogger;
  rules: RulesService;
  llm: LlmService;
};

/** The approval inbox: drafts waiting for a person, and the conversation around them. */
export function registerDraftRoutes(fastify: FastifyInstance, deps: DraftRouteDeps): void {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/drafts",
    {
      schema: {
        tags: ["inbox"],
        summary: "List drafts, newest first (cursor-paginated)",
        querystring: draftListQuerySchema,
        response: { 200: draftListResponseSchema }
      }
    },
    async (request) => listDrafts(deps.prisma, request.query)
  );

  app.get(
    "/api/drafts/counts",
    {
      schema: {
        tags: ["inbox"],
        summary: "Count pending and failed drafts",
        response: { 200: draftCountsSchema }
      }
    },
    async () => countDrafts(deps.prisma)
  );

  app.post(
    "/api/drafts/:id/approve",
    {
      schema: {
        tags: ["inbox"],
        summary: "Send a draft, optionally with edited text",
        params: draftIdParamsSchema,
        body: approveDraftBodySchema,
        response: { 200: draftViewSchema }
      }
    },
    async (request) => {
      await sendDraft(deps, request.params.id, { mode: "manual", text: request.body.text });
      return getDraftView(deps.prisma, request.params.id);
    }
  );

  app.post(
    "/api/drafts/:id/reject",
    {
      schema: {
        tags: ["inbox"],
        summary: "Reject a draft without sending",
        params: draftIdParamsSchema,
        body: rejectDraftBodySchema,
        response: { 200: draftViewSchema }
      }
    },
    async (request) => rejectDraft(deps.prisma, request.params.id, request.body.reason)
  );

  app.post(
    "/api/drafts/:id/regenerate",
    {
      schema: {
        tags: ["inbox"],
        summary: "Draft a new reply for the same message",
        params: draftIdParamsSchema,
        response: { 200: draftViewSchema }
      }
    },
    async (request) => regenerateDraft(deps.prisma, deps, request.params.id)
  );

  app.get(
    "/api/threads/:id/messages",
    {
      schema: {
        tags: ["inbox"],
        summary: "A conversation's messages, oldest first",
        params: draftIdParamsSchema,
        querystring: threadMessagesQuerySchema,
        response: { 200: threadMessagesResponseSchema }
      }
    },
    async (request) => ({
      items: await listThreadMessages(deps.prisma, request.params.id, request.query.limit)
    })
  );
}
