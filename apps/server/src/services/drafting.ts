import { DraftSource, HoldReason, ReplyPolicy } from "@prisma/client";
import { LlmDraft } from "../types/llm";
import { LlmService } from "./llm";
import { RulesService } from "./rules";

/** Below this confidence a draft waits for a person instead of being sent automatically. */
export const AUTO_SEND_MIN_CONFIDENCE = 0.6;

export type GeneratedDraft = LlmDraft & { source: DraftSource };

export type DraftingDeps = {
  rules: RulesService;
  llm: LlmService;
};

/**
 * Produces a reply for a customer message: the segment's fixed template if it has one, else a
 * keyword rule, else the LLM. Used by the webhook worker and the inbox's "Regenerate".
 */
export async function generateReply(
  deps: DraftingDeps,
  policy: Pick<ReplyPolicy, "template">,
  text: string
): Promise<GeneratedDraft> {
  const template = policy.template?.trim();
  if (template) {
    return {
      source: DraftSource.TEMPLATE,
      intent: "general_question",
      confidence: 0.99,
      reply: template,
      needs_human_approval: false
    };
  }

  const ruleDraft = deps.rules.generateDraft(text);
  if (ruleDraft) return { ...ruleDraft, source: DraftSource.RULE };

  return { ...(await deps.llm.generateDraft(text)), source: DraftSource.LLM };
}

/** Why a draft must wait for a person, or null when it may be sent automatically. */
export function holdReasonFor(
  policy: Pick<ReplyPolicy, "autoSend" | "requireHumanApproval">,
  draft: Pick<LlmDraft, "confidence" | "needs_human_approval">
): HoldReason | null {
  if (!policy.autoSend) return HoldReason.POLICY_NO_AUTOSEND;
  if (policy.requireHumanApproval) return HoldReason.POLICY_NEEDS_APPROVAL;
  if (draft.confidence < AUTO_SEND_MIN_CONFIDENCE) return HoldReason.LOW_CONFIDENCE;
  if (draft.needs_human_approval) return HoldReason.MODEL_FLAGGED;
  return null;
}
