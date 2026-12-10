import assert from "node:assert/strict";
import test from "node:test";
import { DraftSource, HoldReason } from "@prisma/client";
import { generateReply, holdReasonFor } from "../../apps/server/src/services/drafting";
import { LlmDraft } from "../../apps/server/src/types/llm";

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
  const deps = (rule: LlmDraft | null) => ({
    rules: { generateDraft: () => rule },
    llm: {
      generateDraft: async () => {
        llmCalls += 1;
        return llmDraft;
      }
    }
  });

  const templated = await generateReply(deps(ruleDraft), { template: "  Thanks! " }, "price?");
  assert.equal(templated.source, DraftSource.TEMPLATE);
  assert.equal(templated.reply, "Thanks!");

  const ruled = await generateReply(deps(ruleDraft), { template: null }, "price?");
  assert.equal(ruled.source, DraftSource.RULE);
  assert.equal(ruled.reply, "from rule");

  const fromLlm = await generateReply(deps(null), { template: "   " }, "hello");
  assert.equal(fromLlm.source, DraftSource.LLM);
  assert.equal(fromLlm.reply, "from llm");
  assert.equal(llmCalls, 1, "the LLM is only called when nothing else matched");
});
