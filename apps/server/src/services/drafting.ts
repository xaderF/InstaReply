import { ContactSegment, DraftSource, HoldReason, ReplyPolicy } from "@prisma/client";
import { HistoryEntry, Intent, LlmDraft } from "../types/llm";
import { LlmService } from "./llm";
import { RulesService } from "./rules";

/** Below this confidence a draft waits for a person instead of being sent automatically. */
export const AUTO_SEND_MIN_CONFIDENCE = 0.6;

/**
 * LLM drafts with these intents always wait for a person, whatever the model says. Enforced
 * here in code because a prompt alone can be talked out of it.
 */
export const ALWAYS_REVIEW_INTENTS: readonly Intent[] = ["refund"];

export type GeneratedDraft = LlmDraft & { source: DraftSource };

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
      intent: "general_question",
      confidence: 0.99,
      reply: template,
      needs_human_approval: false
    };
  }

  const ruleDraft = deps.rules.generateDraft(text);
  if (ruleDraft) return { ...ruleDraft, source: DraftSource.RULE };

  // Rules only look at the latest message; the LLM gets the conversation around it.
  const llmDraft = await deps.llm.generateDraft({
    latestMessage: text,
    history: await request.loadHistory(),
    contactSegment: request.segment
  });

  return {
    ...llmDraft,
    needs_human_approval:
      llmDraft.needs_human_approval || ALWAYS_REVIEW_INTENTS.includes(llmDraft.intent),
    source: DraftSource.LLM
  };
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
