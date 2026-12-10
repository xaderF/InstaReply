import { ContactSegment, MessageDirection } from "@prisma/client";
import { z } from "zod";

export const intentSchema = z.enum([
  "general_question",
  "pricing",
  "order_support",
  "shipping",
  "refund",
  "unknown"
]);

export const llmDraftSchema = z.object({
  intent: intentSchema,
  confidence: z.number().min(0).max(1),
  reply: z.string().min(1),
  needs_human_approval: z.boolean()
});

export type Intent = z.infer<typeof intentSchema>;
export type LlmDraft = z.infer<typeof llmDraftSchema>;

/** One earlier message in the conversation, oldest first. OUT = sent by the business. */
export type HistoryEntry = { direction: MessageDirection; text: string; at: Date };

/** Everything an LLM provider gets to draft a reply. */
export type DraftInput = {
  latestMessage: string;
  /** Earlier messages in the same thread, oldest first, already trimmed to a budget. */
  history: HistoryEntry[];
  contactSegment: ContactSegment;
  /** The owner's facts and profile (knowledge base); empty when none are written yet. */
  businessContext?: string;
};
