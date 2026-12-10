import assert from "node:assert/strict";
import test from "node:test";
import { DraftSource, HoldReason } from "@prisma/client";
import { generateReply, holdReasonFor } from "../../apps/server/src/services/drafting";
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

  const fromLlm = await generateReply(deps(null), { template: "   " }, request("hello"));
  assert.equal(fromLlm.source, DraftSource.LLM);
  assert.equal(fromLlm.reply, "from llm");
  assert.equal(llmCalls, 1, "the LLM is only called when nothing else matched");
  assert.equal(historyLoads, 1, "history is only loaded for the LLM");
});

test("the LLM gets the history, and refund drafts always need a person", async () => {
  let received: unknown;
  const deps = {
    rules: { generateDraft: () => null },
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
    contactSegment: "STRANGER"
  });
  assert.equal(draft.needs_human_approval, true, "forced in code despite the model saying false");
});
