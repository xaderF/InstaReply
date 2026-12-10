import { PrismaClient, ReplyRule } from "@prisma/client";
import { FastifyInstance } from "fastify";
import { ZodTypeProvider } from "fastify-type-provider-zod";
import { ValidationError, NotFoundError } from "../http/errors";
import {
  idParamsSchema,
  okResponseSchema,
  ruleBodySchema,
  ruleListResponseSchema,
  ruleReorderBodySchema,
  ruleTestBodySchema,
  ruleTestResponseSchema,
  RuleView,
  ruleViewSchema
} from "../http/schemas";
import { DbRulesService, findMatchingRule } from "../services/rules";

type RuleRouteDeps = {
  prisma: PrismaClient;
  rules: DbRulesService;
};

export function toRuleView(rule: ReplyRule): RuleView {
  return {
    id: rule.id,
    name: rule.name,
    keywords: rule.keywords,
    matchMode: rule.matchMode,
    intent: rule.intent,
    replyTemplate: rule.replyTemplate,
    confidence: rule.confidence,
    priority: rule.priority,
    enabled: rule.enabled,
    segments: rule.segments,
    requireApproval: rule.requireApproval,
    timesMatched: rule.timesMatched,
    lastMatchedAt: rule.lastMatchedAt?.toISOString() ?? null
  };
}

const PRIORITY_ORDER = [{ priority: "asc" as const }, { createdAt: "asc" as const }];

/** Keyword rules, editable in the console. Lower priority runs first. */
export function registerRuleRoutes(fastify: FastifyInstance, deps: RuleRouteDeps): void {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const { prisma, rules } = deps;

  const findRule = async (id: string) => {
    const rule = await prisma.replyRule.findUnique({ where: { id } });
    if (!rule) throw new NotFoundError("Rule not found");
    return rule;
  };

  app.get(
    "/api/rules",
    {
      schema: {
        tags: ["rules"],
        summary: "List rules in priority order",
        response: { 200: ruleListResponseSchema }
      }
    },
    async () => ({
      items: (await prisma.replyRule.findMany({ orderBy: PRIORITY_ORDER })).map(toRuleView)
    })
  );

  app.post(
    "/api/rules",
    {
      schema: {
        tags: ["rules"],
        summary: "Add a rule (it runs after the existing ones)",
        body: ruleBodySchema,
        response: { 200: ruleViewSchema }
      }
    },
    async (request) => {
      const last = await prisma.replyRule.aggregate({ _max: { priority: true } });
      const rule = await prisma.replyRule.create({
        data: { ...request.body, priority: (last._max.priority ?? 0) + 1 }
      });
      rules.invalidate();
      return toRuleView(rule);
    }
  );

  app.put(
    "/api/rules/:id",
    {
      schema: {
        tags: ["rules"],
        summary: "Update a rule",
        params: idParamsSchema,
        body: ruleBodySchema,
        response: { 200: ruleViewSchema }
      }
    },
    async (request) => {
      await findRule(request.params.id);
      const rule = await prisma.replyRule.update({
        where: { id: request.params.id },
        data: request.body
      });
      rules.invalidate();
      return toRuleView(rule);
    }
  );

  app.delete(
    "/api/rules/:id",
    {
      schema: {
        tags: ["rules"],
        summary: "Delete a rule (drafts it made keep their text, without the link)",
        params: idParamsSchema,
        response: { 200: okResponseSchema }
      }
    },
    async (request) => {
      await findRule(request.params.id);
      await prisma.replyRule.delete({ where: { id: request.params.id } });
      rules.invalidate();
      return { ok: true as const };
    }
  );

  app.post(
    "/api/rules/reorder",
    {
      schema: {
        tags: ["rules"],
        summary: "Set the priority order: every rule's ID, first to last",
        body: ruleReorderBodySchema,
        response: { 200: ruleListResponseSchema }
      }
    },
    async (request) => {
      const { ids } = request.body;
      const existing = await prisma.replyRule.findMany({ select: { id: true } });
      const known = new Set(existing.map((rule) => rule.id));
      if (
        new Set(ids).size !== ids.length ||
        ids.length !== known.size ||
        !ids.every((id) => known.has(id))
      ) {
        throw new ValidationError("List every rule's ID exactly once", { expected: known.size });
      }

      await prisma.$transaction(
        ids.map((id, index) =>
          prisma.replyRule.update({ where: { id }, data: { priority: index + 1 } })
        )
      );
      rules.invalidate();
      return {
        items: (await prisma.replyRule.findMany({ orderBy: PRIORITY_ORDER })).map(toRuleView)
      };
    }
  );

  app.post(
    "/api/rules/test",
    {
      schema: {
        tags: ["rules"],
        summary: "Which rule would answer this message? (Changes nothing)",
        body: ruleTestBodySchema,
        response: { 200: ruleTestResponseSchema }
      }
    },
    async (request) => {
      const all = await prisma.replyRule.findMany({ orderBy: PRIORITY_ORDER });
      const match = findMatchingRule(all, request.body.text, request.body.segment);
      const rule = match ? all.find((candidate) => candidate.id === match.rule.id) : undefined;
      return { rule: rule ? toRuleView(rule) : null };
    }
  );
}
