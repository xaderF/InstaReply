import { KnowledgeEntry, PrismaClient } from "@prisma/client";
import { FastifyInstance } from "fastify";
import { ZodTypeProvider } from "fastify-type-provider-zod";
import { NotFoundError } from "../http/errors";
import {
  businessProfileSchema,
  idParamsSchema,
  knowledgeEntryBodySchema,
  knowledgeEntryViewSchema,
  knowledgeListResponseSchema,
  okResponseSchema
} from "../http/schemas";
import { CATEGORY_ORDER, KnowledgeService } from "../services/knowledge";

type KnowledgeRouteDeps = {
  prisma: PrismaClient;
  knowledge: KnowledgeService;
};

function toEntryView(entry: KnowledgeEntry, omitted: Set<string>) {
  return {
    id: entry.id,
    title: entry.title,
    content: entry.content,
    category: entry.category,
    enabled: entry.enabled,
    inPrompt: entry.enabled && !omitted.has(entry.id),
    updatedAt: entry.updatedAt.toISOString()
  };
}

/** The business knowledge base: facts the AI answers from, and the business profile. */
export function registerKnowledgeRoutes(fastify: FastifyInstance, deps: KnowledgeRouteDeps): void {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const { prisma, knowledge } = deps;

  const findEntry = async (id: string) => {
    const entry = await prisma.knowledgeEntry.findUnique({ where: { id } });
    if (!entry) throw new NotFoundError("Knowledge entry not found");
    return entry;
  };

  const entryView = async (entry: KnowledgeEntry) =>
    toEntryView(entry, new Set((await knowledge.getContext()).omittedEntryIds));

  app.get(
    "/api/knowledge",
    {
      schema: {
        tags: ["knowledge"],
        summary: "List knowledge entries and how much of the prompt budget they use",
        response: { 200: knowledgeListResponseSchema }
      }
    },
    async () => {
      const [entries, context] = await Promise.all([
        prisma.knowledgeEntry.findMany({ orderBy: [{ title: "asc" }] }),
        knowledge.getContext()
      ]);
      const omitted = new Set(context.omittedEntryIds);
      const items = entries
        .sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category))
        .map((entry) => toEntryView(entry, omitted));
      return {
        items,
        budget: {
          usedChars: context.usedChars,
          budgetChars: context.budgetChars,
          omitted: omitted.size
        }
      };
    }
  );

  app.post(
    "/api/knowledge",
    {
      schema: {
        tags: ["knowledge"],
        summary: "Add a knowledge entry",
        body: knowledgeEntryBodySchema,
        response: { 200: knowledgeEntryViewSchema }
      }
    },
    async (request) => {
      const entry = await prisma.knowledgeEntry.create({ data: request.body });
      knowledge.invalidate();
      return entryView(entry);
    }
  );

  app.put(
    "/api/knowledge/:id",
    {
      schema: {
        tags: ["knowledge"],
        summary: "Update a knowledge entry",
        params: idParamsSchema,
        body: knowledgeEntryBodySchema,
        response: { 200: knowledgeEntryViewSchema }
      }
    },
    async (request) => {
      await findEntry(request.params.id);
      const entry = await prisma.knowledgeEntry.update({
        where: { id: request.params.id },
        data: request.body
      });
      knowledge.invalidate();
      return entryView(entry);
    }
  );

  app.delete(
    "/api/knowledge/:id",
    {
      schema: {
        tags: ["knowledge"],
        summary: "Delete a knowledge entry",
        params: idParamsSchema,
        response: { 200: okResponseSchema }
      }
    },
    async (request) => {
      await findEntry(request.params.id);
      await prisma.knowledgeEntry.delete({ where: { id: request.params.id } });
      knowledge.invalidate();
      return { ok: true as const };
    }
  );

  app.get(
    "/api/business-profile",
    {
      schema: {
        tags: ["knowledge"],
        summary: "The business profile (name, description, tone, sign-off)",
        response: { 200: businessProfileSchema }
      }
    },
    async () => {
      const profile = await prisma.businessProfile.findFirst();
      return {
        name: profile?.name ?? "",
        description: profile?.description ?? null,
        tone: profile?.tone ?? null,
        signOff: profile?.signOff ?? null
      };
    }
  );

  app.put(
    "/api/business-profile",
    {
      schema: {
        tags: ["knowledge"],
        summary: "Save the business profile",
        body: businessProfileSchema,
        response: { 200: businessProfileSchema }
      }
    },
    async (request) => {
      // Empty strings become null so "cleared" and "never set" look the same.
      const data = {
        name: request.body.name,
        description: request.body.description || null,
        tone: request.body.tone || null,
        signOff: request.body.signOff || null
      };
      const existing = await prisma.businessProfile.findFirst();
      const saved = existing
        ? await prisma.businessProfile.update({ where: { id: existing.id }, data })
        : await prisma.businessProfile.create({ data });
      knowledge.invalidate();
      return {
        name: saved.name,
        description: saved.description,
        tone: saved.tone,
        signOff: saved.signOff
      };
    }
  );
}
