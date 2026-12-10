import assert from "node:assert/strict";
import test from "node:test";
import { ContactSegment, RuleMatchMode } from "@prisma/client";
import {
  DEFAULT_RULES,
  findMatchingRule,
  RuleDefinition,
  ruleMatchesText
} from "../../apps/server/src/services/rules";

/** The seeded rules must answer exactly like the old hard-coded KeywordRulesService did. */
const match = (text: string, segment: ContactSegment = "STRANGER") =>
  findMatchingRule(DEFAULT_RULES, text, segment);

test("default rules classify like the old hard-coded rules", () => {
  const cases: Array<[string, string, number]> = [
    ["How much does this cost?", "pricing", 0.95],
    ["I need a refund for my purchase", "refund", 0.9],
    ["Can you share shipping updates?", "shipping", 0.9],
    ["My order invoice has an issue", "order_support", 0.88]
  ];
  for (const [text, intent, confidence] of cases) {
    const result = match(text);
    assert.equal(result?.draft.intent, intent, text);
    assert.equal(result?.draft.confidence, confidence, text);
    assert.equal(result?.draft.needs_human_approval, false);
    assert.match(result?.draft.reply ?? "", /\w/);
  }
  assert.equal(match("Nice weather today."), null);
});

test("rules match whole words, not substrings", () => {
  assert.equal(match("Love the costume!"), null);
  assert.equal(match("That border looks great"), null);
  assert.equal(match("Can you reprice nothing"), null);

  assert.equal(match("What are your PRICES?")?.draft.intent, "pricing");
  assert.equal(match("how   much is it")?.draft.intent, "pricing");
  assert.equal(match("I returned it yesterday")?.draft.intent, "refund");
  assert.equal(match("Two orders, same address")?.draft.intent, "order_support");
});

test("priority order wins: the first matching rule is used", () => {
  // "refund my order" matches both the refund (2) and order (4) rules.
  assert.equal(match("refund my order")?.rule.id, "rule_refund");

  const reordered = DEFAULT_RULES.map((rule) =>
    rule.id === "rule_order" ? { ...rule, priority: 0 } : rule
  );
  assert.equal(findMatchingRule(reordered, "refund my order", "STRANGER")?.rule.id, "rule_order");
});

test("disabled rules are skipped and segment filters apply", () => {
  const rules: RuleDefinition[] = DEFAULT_RULES.map((rule) =>
    rule.id === "rule_pricing" ? { ...rule, enabled: false } : rule
  );
  assert.equal(findMatchingRule(rules, "how much?", "STRANGER"), null);

  const vipOnly = DEFAULT_RULES.map((rule) =>
    rule.id === "rule_pricing" ? { ...rule, segments: ["VIP" as const] } : rule
  );
  assert.equal(findMatchingRule(vipOnly, "how much?", "KNOWN"), null);
  assert.equal(findMatchingRule(vipOnly, "how much?", "VIP")?.rule.id, "rule_pricing");
});

test("ALL mode needs every keyword; empty keyword lists never match", () => {
  const rule = { keywords: ["gift", "wrap"], matchMode: RuleMatchMode.ALL };
  assert.equal(ruleMatchesText(rule, "Do you gift wrap?"), true);
  assert.equal(ruleMatchesText(rule, "Is this a gift?"), false);
  assert.equal(ruleMatchesText({ ...rule, matchMode: RuleMatchMode.ANY }, "Is this a gift?"), true);
  assert.equal(
    ruleMatchesText({ keywords: ["  "], matchMode: RuleMatchMode.ANY }, "anything"),
    false
  );
});

test("keywords with regex characters are matched literally", () => {
  const rule = { keywords: ["c++", "a.b"], matchMode: RuleMatchMode.ANY };
  assert.equal(ruleMatchesText(rule, "axb"), false);
  assert.equal(ruleMatchesText(rule, "is a.b ok"), true);
  assert.equal(ruleMatchesText(rule, "do you teach c++?"), true);
});
