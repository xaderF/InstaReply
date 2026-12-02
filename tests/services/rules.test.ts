import assert from "node:assert/strict";
import test from "node:test";
import { KeywordRulesService } from "../../apps/server/src/services/rules";

test("rules classify pricing requests", () => {
  const rules = new KeywordRulesService();
  const draft = rules.generateDraft("How much does this cost?");

  assert.ok(draft);
  assert.equal(draft.intent, "pricing");
  assert.equal(draft.needs_human_approval, false);
});

test("rules classify refund requests", () => {
  const rules = new KeywordRulesService();
  const draft = rules.generateDraft("I need a refund for my purchase");

  assert.ok(draft);
  assert.equal(draft.intent, "refund");
});

test("rules classify shipping requests", () => {
  const rules = new KeywordRulesService();
  const draft = rules.generateDraft("Can you share shipping updates?");

  assert.ok(draft);
  assert.equal(draft.intent, "shipping");
});

test("rules classify order support requests", () => {
  const rules = new KeywordRulesService();
  const draft = rules.generateDraft("My order invoice has an issue");

  assert.ok(draft);
  assert.equal(draft.intent, "order_support");
});

test("rules return null for unknown topics", () => {
  const rules = new KeywordRulesService();
  const draft = rules.generateDraft("Nice weather today.");

  assert.equal(draft, null);
});

test("rules match whole words, not substrings", () => {
  const rules = new KeywordRulesService();

  assert.equal(rules.generateDraft("Love the costume!"), null);
  assert.equal(rules.generateDraft("That border looks great"), null);
  assert.equal(rules.generateDraft("Can you reprice nothing"), null);

  assert.equal(rules.generateDraft("What are your PRICES?")?.intent, "pricing");
  assert.equal(rules.generateDraft("how   much is it")?.intent, "pricing");
  assert.equal(rules.generateDraft("I returned it yesterday")?.intent, "refund");
  assert.equal(rules.generateDraft("Two orders, same address")?.intent, "order_support");
});
