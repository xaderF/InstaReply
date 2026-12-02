import { LlmDraft } from "../types/llm";

/** Prompt and failure fallback shared by every LLM provider, so providers stay interchangeable. */

export const DRAFT_SYSTEM_PROMPT =
  "You are an Instagram support assistant. Return strict JSON only with keys: intent, confidence, reply, needs_human_approval. " +
  "intent must be one of: general_question, pricing, order_support, shipping, refund, unknown. " +
  "confidence must be 0..1. reply must be concise and friendly.";

export function draftUserPrompt(text: string): string {
  return `Incoming DM: "${text}"`;
}

/** Used when a provider errors or returns unusable output: never auto-sends. */
export const FALLBACK_DRAFT: LlmDraft = {
  intent: "unknown",
  confidence: 0.0,
  reply: "Thanks for your message. A team member will review this shortly.",
  needs_human_approval: true
};
