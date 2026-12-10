import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import Fastify, { FastifyInstance } from "fastify";
import { registerHttp } from "../../apps/server/src/http/setup";
import { registerRuleRoutes } from "../../apps/server/src/routes/rules";
import { DbRulesService, DEFAULT_RULES } from "../../apps/server/src/services/rules";
import { createTestPrisma, resetDatabase, seedDefaultRules } from "./db";

const prisma = createTestPrisma();
let app: FastifyInstance;
let rules: DbRulesService;

beforeEach(async () => {
  await resetDatabase(prisma);
  await seedDefaultRules(prisma);
  rules = new DbRulesService(prisma);
  app = Fastify();
  registerHttp(app);
  registerRuleRoutes(app, { prisma, rules });
  await app.ready();
});
afterEach(() => app.close());
after(() => prisma.$disconnect());

const newRule = {
  name: "Gift wrap",
  keywords: ["Gift", "wrap", "gift"],
  matchMode: "ALL",
  intent: "general_question",
  replyTemplate: "Yes! Gift wrap is free, just mention it at checkout.",
  segments: ["KNOWN", "VIP"],
  requireApproval: true
};

test("the migration seeds exactly the rules the code expects", async () => {
  const seeded = await prisma.replyRule.findMany({ orderBy: { priority: "asc" } });
  assert.deepEqual(
    seeded.map(
      ({
        id,
        name,
        keywords,
        matchMode,
        intent,
        replyTemplate,
        confidence,
        priority,
        enabled,
        segments,
        requireApproval
      }) => ({
        id,
        name,
        keywords,
        matchMode,
        intent,
        replyTemplate,
        confidence,
        priority,
        enabled,
        segments,
        requireApproval
      })
    ),
    DEFAULT_RULES
  );
});

test("create appends at the end, with keywords lower-cased and de-duplicated", async () => {
  const response = await app.inject({ method: "POST", url: "/api/rules", payload: newRule });
  assert.equal(response.statusCode, 200);
  const rule = response.json();
  assert.equal(rule.priority, 5);
  assert.deepEqual(rule.keywords, ["gift", "wrap"]);
  assert.equal(rule.timesMatched, 0);
});

test("validation: unknown intents and empty keyword lists are rejected", async () => {
  for (const payload of [
    { ...newRule, intent: "gossip" },
    { ...newRule, keywords: [] }
  ]) {
    const response = await app.inject({ method: "POST", url: "/api/rules", payload });
    assert.equal(response.statusCode, 400);
  }
});

test("update and delete; the cache is invalidated after each write", async () => {
  assert.equal((await rules.match("how much?", "STRANGER"))?.rule.id, "rule_pricing");

  await app.inject({
    method: "PUT",
    url: "/api/rules/rule_pricing",
    payload: { ...DEFAULT_RULES[0], enabled: false }
  });
  assert.equal(await rules.match("how much?", "STRANGER"), null, "disabled right away");

  await app.inject({ method: "DELETE", url: "/api/rules/rule_shipping" });
  assert.equal(await rules.match("tracking please", "STRANGER"), null);

  const missing = await app.inject({ method: "PUT", url: "/api/rules/nope", payload: newRule });
  assert.equal(missing.statusCode, 404);
});

test("reorder sets priorities and changes which rule wins", async () => {
  assert.equal((await rules.match("refund my order", "STRANGER"))?.rule.id, "rule_refund");

  const ids = ["rule_order", "rule_pricing", "rule_refund", "rule_shipping"];
  const response = await app.inject({
    method: "POST",
    url: "/api/rules/reorder",
    payload: { ids }
  });
  assert.deepEqual(
    response.json().items.map((r: { id: string; priority: number }) => [r.id, r.priority]),
    ids.map((id, index) => [id, index + 1])
  );
  assert.equal((await rules.match("refund my order", "STRANGER"))?.rule.id, "rule_order");
});

test("reorder must list every rule exactly once", async () => {
  for (const ids of [
    ["rule_order", "rule_pricing"],
    ["rule_order", "rule_order", "rule_refund", "rule_shipping"],
    ["rule_order", "rule_pricing", "rule_refund", "nope"]
  ]) {
    const response = await app.inject({
      method: "POST",
      url: "/api/rules/reorder",
      payload: { ids }
    });
    assert.equal(response.statusCode, 400, JSON.stringify(ids));
  }
  const unchanged = await prisma.replyRule.findMany({ orderBy: { priority: "asc" } });
  assert.deepEqual(
    unchanged.map((r) => r.id),
    DEFAULT_RULES.map((r) => r.id)
  );
});

test("the test endpoint applies segments and changes nothing", async () => {
  await app.inject({ method: "POST", url: "/api/rules", payload: newRule });
  const test = (text: string, segment: string) =>
    app
      .inject({ method: "POST", url: "/api/rules/test", payload: { text, segment } })
      .then((r) => r.json().rule);

  assert.equal((await test("can you gift wrap it", "VIP"))?.name, "Gift wrap");
  assert.equal(await test("can you gift wrap it", "STRANGER"), null);
  assert.equal(await test("nice weather", "VIP"), null);
  assert.equal(
    (await prisma.replyRule.findFirstOrThrow({ where: { name: "Gift wrap" } })).timesMatched,
    0
  );
});

test("recordMatch counts matches without touching the cached rules", async () => {
  await rules.match("price?", "STRANGER");
  await rules.recordMatch("rule_pricing", new Date("2026-12-01T10:00:00Z"));
  await rules.recordMatch("rule_pricing", new Date("2026-12-02T10:00:00Z"));
  const rule = await prisma.replyRule.findUniqueOrThrow({ where: { id: "rule_pricing" } });
  assert.equal(rule.timesMatched, 2);
  assert.equal(rule.lastMatchedAt?.toISOString(), "2026-12-02T10:00:00.000Z");
});
