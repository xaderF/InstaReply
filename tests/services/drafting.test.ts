import assert from "node:assert/strict";
import test from "node:test";
import { DraftSource, HoldReason } from "@prisma/client";
import { generateReply, holdReasonFor } from "../../apps/server/src/services/drafting";
import { staticKnowledge } from "../../apps/server/src/services/knowledge";
import {
  DEFAULT_RULES,
  RuleDefinition,
  RulesService,
  StaticRulesService
} from "../../apps/server/src/services/rules";
import { LlmDraft } from "../../apps/server/src/types/llm";

let historyLoads = 0;
function request(text: string) {
  return {
    text,
    segment: "STRANGER" as const,
    loadHistory: async () => {
      historyLoads += 1;
      return [{ direction: "IN" as const, text: "earlier", at: new Date() }];
    }
  };
}

const confident = { confidence: 0.9, needs_human_approval: false };
const open = { autoSend: true, requireHumanApproval: false };

test("holdReasonFor: one reason per policy and guardrail branch", () => {
  const cases: Array<
    [Parameters<typeof holdReasonFor>[0], Parameters<typeof holdReasonFor>[1], HoldReason | null]
  > = [
    [{ autoSend: false, requireHumanApproval: false }, confident, HoldReason.POLICY_NO_AUTOSEND],
    [{ autoSend: false, requireHumanApproval: true }, confident, HoldReason.POLICY_NO_AUTOSEND],
    [{ autoSend: true, requireHumanApproval: true }, confident, HoldReason.POLICY_NEEDS_APPROVAL],
    [open, { confidence: 0.59, needs_human_approval: false }, HoldReason.LOW_CONFIDENCE],
    [open, { confidence: 0.9, needs_human_approval: true }, HoldReason.MODEL_FLAGGED],
    [open, { ...confident, rule: { requireApproval: true } }, HoldReason.RULE_NEEDS_APPROVAL],
    [
      { autoSend: true, requireHumanApproval: true },
      { ...confident, rule: { requireApproval: true } },
      HoldReason.POLICY_NEEDS_APPROVAL
    ],
    [open, { ...confident, rule: { requireApproval: false } }, null],
    [open, { confidence: 0.6, needs_human_approval: false }, null],
    [open, confident, null]
  ];

  for (const [policy, draft, expected] of cases) {
    assert.equal(holdReasonFor(policy, draft), expected, JSON.stringify({ policy, draft }));
  }
});

test("generateReply prefers template, then rules, then the LLM, and labels the source", async () => {
  const llmDraft: LlmDraft = {
    intent: "unknown",
    confidence: 0.4,
    reply: "from llm",
    needs_human_approval: true
  };
  const ruleDraft: LlmDraft = {
    ...llmDraft,
    intent: "pricing",
    reply: "from rule",
    confidence: 0.95
  };
  let llmCalls = 0;
  const pricingRule: RuleDefinition = { ...DEFAULT_RULES[0], replyTemplate: ruleDraft.reply };
  const deps = (rule: LlmDraft | null) => ({
    rules: new StaticRulesService(rule ? [pricingRule] : []),
    llm: {
      generateDraft: async () => {
        llmCalls += 1;
        return llmDraft;
      }
    }
  });

  const templated = await generateReply(
    deps(ruleDraft),
    { template: "  Thanks! " },
    request("price?")
  );
  assert.equal(templated.source, DraftSource.TEMPLATE);
  assert.equal(templated.reply, "Thanks!");

  const ruled = await generateReply(deps(ruleDraft), { template: null }, request("price?"));
  assert.equal(ruled.source, DraftSource.RULE);
  assert.equal(ruled.reply, "from rule");
  assert.deepEqual(ruled.rule, { id: "rule_pricing", name: "Pricing", requireApproval: false });

  const fromLlm = await generateReply(deps(null), { template: "   " }, request("hello"));
  assert.equal(fromLlm.source, DraftSource.LLM);
  assert.equal(fromLlm.reply, "from llm");
  assert.equal(llmCalls, 1, "the LLM is only called when nothing else matched");
  assert.equal(historyLoads, 1, "history is only loaded for the LLM");
});

test("the LLM gets the history, and refund drafts always need a person", async () => {
  let received: unknown;
  const deps = {
    rules: new StaticRulesService([]),
    llm: {
      generateDraft: async (input: unknown) => {
        received = input;
        return {
          intent: "refund" as const,
          confidence: 0.95,
          reply: "Refund on its way!",
          needs_human_approval: false
        };
      }
    }
  };

  const draft = await generateReply(deps, { template: null }, request("I want my money back"));
  assert.deepEqual(received, {
    latestMessage: "I want my money back",
    history: [
      {
        direction: "IN",
        text: "earlier",
        at: (received as { history: Array<{ at: Date }> }).history[0].at
      }
    ],
    contactSegment: "STRANGER",
    businessContext: undefined
  });
  assert.equal(draft.needs_human_approval, true, "forced in code despite the model saying false");
});

test("the LLM gets the business facts; rules never see them", async () => {
  let received: { businessContext?: string } | undefined;
  const rules: RulesService = new StaticRulesService([]);
  const deps = {
    rules,
    knowledge: staticKnowledge("- Tote bag: $25"),
    llm: {
      generateDraft: async (input: { businessContext?: string }) => {
        received = input;
        return {
          intent: "pricing" as const,
          confidence: 0.9,
          reply: "It's $25!",
          needs_human_approval: false
        };
      }
    }
  };

  await generateReply(deps, { template: null }, request("how much is the tote?"));
  assert.equal(received?.businessContext, "- Tote bag: $25");
});

test("rules are filtered by segment and respect requireApproval", async () => {
  const vipOnly: RuleDefinition = {
    ...DEFAULT_RULES[0],
    id: "vip_pricing",
    name: "VIP pricing",
    segments: ["VIP"],
    requireApproval: true,
    replyTemplate: "VIP prices"
  };
  const llm = {
    generateDraft: async () => ({
      intent: "unknown" as const,
      confidence: 0.5,
      reply: "llm",
      needs_human_approval: false
    })
  };
  const deps = { rules: new StaticRulesService([vipOnly]), llm };
  const stranger = await generateReply(deps, { template: null }, request("price?"));
  assert.equal(stranger.source, DraftSource.LLM, "the VIP-only rule is skipped for strangers");

  const vip = await generateReply(
    deps,
    { template: null },
    { ...request("price?"), segment: "VIP" }
  );
  assert.equal(vip.reply, "VIP prices");
  assert.equal(holdReasonFor(open, vip), HoldReason.RULE_NEEDS_APPROVAL);
});
