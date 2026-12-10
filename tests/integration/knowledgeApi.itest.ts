import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import Fastify, { FastifyInstance } from "fastify";
import { registerHttp } from "../../apps/server/src/http/setup";
import { registerDraftRoutes } from "../../apps/server/src/routes/drafts";
import { registerKnowledgeRoutes } from "../../apps/server/src/routes/knowledge";
import { KnowledgeService } from "../../apps/server/src/services/knowledge";
import { DbRulesService } from "../../apps/server/src/services/rules";
import { DraftInput } from "../../apps/server/src/types/llm";
import { createTestEnv } from "../helpers/env";
import { createTestPrisma, resetDatabase, seedDefaultRules } from "./db";

const prisma = createTestPrisma();
let app: FastifyInstance;
let llmInputs: DraftInput[];
let sends: number;

beforeEach(async () => {
  await resetDatabase(prisma);
  await seedDefaultRules(prisma);
  llmInputs = [];
  sends = 0;
  app = Fastify();
  registerHttp(app);
  const knowledge = new KnowledgeService(prisma, 300);
  registerKnowledgeRoutes(app, { prisma, knowledge });
  registerDraftRoutes(app, {
    prisma,
    env: createTestEnv(),
    logger: app.log,
    ig: {
      async sendMessage() {
        sends += 1;
        return { messageId: "never", latencyMs: 1 };
      }
    },
    rules: new DbRulesService(prisma),
    knowledge,
    llm: {
      async generateDraft(input) {
        llmInputs.push(input);
        return {
          intent: "shipping",
          confidence: 0.85,
          reply: "Yes, we ship to Canada for $8.",
          needs_human_approval: false
        };
      }
    }
  });
  await app.ready();
});
afterEach(() => app.close());
after(() => prisma.$disconnect());

const post = (url: string, payload: Record<string, unknown>) =>
  app.inject({ method: "POST", url, payload });

test("knowledge entries: create, list with the prompt budget, update, delete", async () => {
  const created = await post("/api/knowledge", {
    title: "Ship to Canada",
    content: "Yes, flat $8, 5-7 business days.",
    category: "SHIPPING"
  });
  assert.equal(created.statusCode, 200);
  const entry = created.json();
  assert.equal(entry.inPrompt, true);

  const list = (await app.inject({ method: "GET", url: "/api/knowledge" })).json();
  assert.equal(list.items.length, 1);
  assert.equal(list.budget.budgetChars, 300);
  assert.ok(list.budget.usedChars > 0);

  const updated = await app.inject({
    method: "PUT",
    url: `/api/knowledge/${entry.id}`,
    payload: { title: "Ship to Canada", content: "Yes, $8.", category: "SHIPPING", enabled: false }
  });
  assert.equal(updated.json().inPrompt, false);

  assert.equal(
    (await app.inject({ method: "DELETE", url: `/api/knowledge/${entry.id}` })).statusCode,
    200
  );
  const missing = await app.inject({ method: "DELETE", url: `/api/knowledge/${entry.id}` });
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json().error.code, "not_found");
});

test("validation: title and content are required", async () => {
  const response = await post("/api/knowledge", { title: " ", content: "x" });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, "validation_failed");
});

test("entries over the budget are flagged as not in the prompt", async () => {
  for (const title of ["A", "B", "C", "D", "E"]) {
    await post("/api/knowledge", { title, content: "x".repeat(90), category: "FAQ" });
  }
  const list = (await app.inject({ method: "GET", url: "/api/knowledge" })).json();
  const outside = list.items.filter((item: { inPrompt: boolean }) => !item.inPrompt);
  assert.ok(outside.length > 0);
  assert.equal(list.budget.omitted, outside.length);
  assert.ok(list.budget.usedChars <= 300);
});

test("business profile: empty by default, saved, and blank fields become null", async () => {
  const empty = (await app.inject({ method: "GET", url: "/api/business-profile" })).json();
  assert.deepEqual(empty, { name: "", description: null, tone: null, signOff: null });

  const payload = {
    name: "Maya Designs",
    description: "Handmade bags",
    tone: "",
    signOff: "— Maya"
  };
  const saved = await app.inject({ method: "PUT", url: "/api/business-profile", payload });
  assert.deepEqual(saved.json(), { ...payload, tone: null });

  await app.inject({
    method: "PUT",
    url: "/api/business-profile",
    payload: { ...payload, name: "Maya" }
  });
  assert.equal(await prisma.businessProfile.count(), 1, "single row, updated in place");
});

test("preview: the AI sees facts saved a moment ago (the cache is invalidated)", async () => {
  await post("/api/drafts/preview", { text: "Do you ship to Canada?" });
  assert.equal(llmInputs.at(-1)?.businessContext, "");

  await post("/api/knowledge", { title: "Canada", content: "Yes, $8", category: "SHIPPING" });
  await app.inject({
    method: "PUT",
    url: "/api/business-profile",
    payload: { name: "Maya Designs", description: null, tone: null, signOff: null }
  });
  const preview = await post("/api/drafts/preview", {
    text: "Do you ship to Canada?",
    segment: "KNOWN"
  });

  assert.equal(preview.statusCode, 200);
  assert.match(
    llmInputs.at(-1)?.businessContext ?? "",
    /Business name: Maya Designs[\s\S]*- Canada: Yes, \$8/
  );
  assert.deepEqual(preview.json(), {
    reply: "Yes, we ship to Canada for $8.",
    source: "LLM",
    intent: "shipping",
    confidence: 0.85,
    rule: null,
    holdReason: null
  });
});

test("preview reports rule matches and what the policy would do", async () => {
  const stranger = (await post("/api/drafts/preview", { text: "how much is it?" })).json();
  assert.equal(stranger.source, "RULE");
  assert.deepEqual(stranger.rule, { id: "rule_pricing", name: "Pricing" });
  assert.equal(stranger.holdReason, null);

  const vip = (
    await post("/api/drafts/preview", { text: "how much is it?", segment: "VIP" })
  ).json();
  assert.equal(vip.holdReason, "POLICY_NO_AUTOSEND");
  assert.equal(llmInputs.length, 0, "a rule match never calls the AI");
});

test("preview saves and sends nothing", async () => {
  await post("/api/drafts/preview", { text: "how much is it?" });
  await post("/api/drafts/preview", { text: "Do you ship to Canada?", segment: "VIP" });

  const counts = await Promise.all([
    prisma.message.count(),
    prisma.replyDraft.count(),
    prisma.deliveryLog.count(),
    prisma.thread.count(),
    prisma.contact.count(),
    prisma.replyPolicy.count()
  ]);
  assert.deepEqual(counts, [0, 0, 0, 0, 0, 0]);
  assert.equal(sends, 0);
  const pricing = await prisma.replyRule.findUniqueOrThrow({ where: { id: "rule_pricing" } });
  assert.equal(pricing.timesMatched, 0, "previews don't count as rule matches");
});
