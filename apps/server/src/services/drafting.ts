import { ContactSegment, DraftSource, HoldReason, ReplyPolicy } from "@prisma/client";
import { HistoryEntry, Intent, LlmDraft } from "../types/llm";
import { KnowledgeSource } from "./knowledge";
import { LlmService } from "./llm";
import { RulesService } from "./rules";

/** Below this confidence a draft waits for a person instead of being sent automatically. */
export const AUTO_SEND_MIN_CONFIDENCE = 0.6;

/**
 * LLM drafts with these intents always wait for a person, whatever the model says. Enforced
 * here in code because a prompt alone can be talked out of it.
 */
export const ALWAYS_REVIEW_INTENTS: readonly Intent[] = ["refund"];

export type GeneratedDraft = LlmDraft & {
  source: DraftSource;
  /** The keyword rule that produced it, when source = RULE. */
  rule: { id: string; name: string; requireApproval: boolean } | null;
};

export type ReplyRequest = {
  /** The customer's message being answered. */
  text: string;
  segment: ContactSegment;
  /** Earlier messages in the thread. Only called when the LLM is used, to skip the query otherwise. */
  loadHistory: () => Promise<HistoryEntry[]>;
};

export type DraftingDeps = {
  rules: RulesService;
  llm: LlmService;
  /** The business facts for the AI. Optional so tests can leave it out. */
  knowledge?: KnowledgeSource;
};

/**
 * Produces a reply for a customer message: the segment's fixed template if it has one, else a
 * keyword rule, else the LLM. Used by the webhook worker and the inbox's "Regenerate".
 */
export async function generateReply(
  deps: DraftingDeps,
  policy: Pick<ReplyPolicy, "template">,
  request: ReplyRequest
): Promise<GeneratedDraft> {
  const { text } = request;
  const template = policy.template?.trim();
  if (template) {
    return {
      source: DraftSource.TEMPLATE,
      rule: null,
      intent: "general_question",
      confidence: 0.99,
      reply: template,
      needs_human_approval: false
    };
  }

  const matched = await deps.rules.match(text, request.segment);
  if (matched) {
    const { id, name, requireApproval } = matched.rule;
    return { ...matched.draft, source: DraftSource.RULE, rule: { id, name, requireApproval } };
  }

  // Rules only look at the latest message; the LLM gets the conversation and the business facts.
  const [history, context] = await Promise.all([
    request.loadHistory(),
    deps.knowledge?.getContext(text)
  ]);
  const llmDraft = await deps.llm.generateDraft({
    latestMessage: text,
    history,
    contactSegment: request.segment,
    businessContext: context?.text
  });

  return {
    ...llmDraft,
    needs_human_approval:
      llmDraft.needs_human_approval || ALWAYS_REVIEW_INTENTS.includes(llmDraft.intent),
    source: DraftSource.LLM,
    rule: null
  };
}

/** Why a draft must wait for a person, or null when it may be sent automatically. */
export function holdReasonFor(
  policy: Pick<ReplyPolicy, "autoSend" | "requireHumanApproval">,
  draft: Pick<LlmDraft, "confidence" | "needs_human_approval"> & {
    rule?: { requireApproval: boolean } | null;
  }
): HoldReason | null {
  if (!policy.autoSend) return HoldReason.POLICY_NO_AUTOSEND;
  if (policy.requireHumanApproval) return HoldReason.POLICY_NEEDS_APPROVAL;
  if (draft.rule?.requireApproval) return HoldReason.RULE_NEEDS_APPROVAL;
  if (draft.confidence < AUTO_SEND_MIN_CONFIDENCE) return HoldReason.LOW_CONFIDENCE;
  if (draft.needs_human_approval) return HoldReason.MODEL_FLAGGED;
  return null;
}
