import type {
  ContactSegment,
  DraftSource,
  DraftStatus,
  DraftView,
  HoldReason,
  KnowledgeCategory
} from "../api/types";
import { formatPercent } from "./format";

/** Plain-English wording for API enums, in one place so it's easy to reword. */

export const SEGMENTS = [
  "STRANGER",
  "KNOWN",
  "FRIEND",
  "VIP"
] as const satisfies readonly ContactSegment[];

export const SEGMENT_LABEL: Record<ContactSegment, string> = {
  STRANGER: "Stranger",
  KNOWN: "Known",
  FRIEND: "Friend",
  VIP: "VIP"
};

export const SEGMENT_DESCRIPTION: Record<ContactSegment, string> = {
  STRANGER: "Everyone new. The default for unknown accounts.",
  KNOWN: "Customers you've talked to before.",
  FRIEND: "People you know personally; usually answer yourself.",
  VIP: "Important customers or partners; always check replies."
};

export const SOURCE_LABEL: Record<DraftSource, string> = {
  TEMPLATE: "Template",
  RULE: "Keyword rule",
  LLM: "AI draft",
  MANUAL: "Typed by you"
};

export const STATUS_LABEL: Record<DraftStatus, string> = {
  PENDING: "Needs review",
  SENDING: "Sending",
  SENT: "Sent",
  AUTO_SENT: "Sent automatically",
  REJECTED: "Rejected",
  FAILED: "Send failed",
  EXPIRED: "Window closed",
  SUPERSEDED: "Replaced by a newer message"
};

export const INTENT_LABEL: Record<string, string> = {
  general_question: "General question",
  pricing: "Pricing",
  order_support: "Order support",
  shipping: "Shipping",
  refund: "Refund",
  unknown: "Unclear"
};

/** Intents a keyword rule can assign, in the order the rule editor lists them. */
export const RULE_INTENTS = [
  "pricing",
  "shipping",
  "order_support",
  "refund",
  "general_question",
  "unknown"
] as const;
export type RuleIntent = (typeof RULE_INTENTS)[number];

/** Rules store their topic as text; anything unrecognised is treated as a general question. */
export function asRuleIntent(value: string | undefined): RuleIntent {
  return (RULE_INTENTS as readonly string[]).includes(value ?? "")
    ? (value as RuleIntent)
    : "general_question";
}

export const KNOWLEDGE_CATEGORIES = [
  "PRICING",
  "SHIPPING",
  "POLICY",
  "HOURS",
  "FAQ",
  "OTHER"
] as const satisfies readonly KnowledgeCategory[];

export const KNOWLEDGE_CATEGORY_LABEL: Record<KnowledgeCategory, string> = {
  PRICING: "Pricing",
  SHIPPING: "Shipping & delivery",
  POLICY: "Policies",
  HOURS: "Hours",
  FAQ: "FAQ",
  OTHER: "Other"
};

export function intentLabel(intent: string): string {
  return INTENT_LABEL[intent] ?? intent;
}

/** Why a draft is waiting for a person, in the words shown on its card. */
export function holdReasonText(
  draft: Pick<DraftView, "holdReason" | "confidence"> & {
    customer: Pick<DraftView["customer"], "segment">;
    rule?: DraftView["rule"];
  }
): string | null {
  const reason: HoldReason | null = draft.holdReason;
  if (!reason) return null;
  const segment = SEGMENT_LABEL[draft.customer.segment];
  switch (reason) {
    case "POLICY_NO_AUTOSEND":
      return `Auto-send is off for ${segment} contacts`;
    case "POLICY_NEEDS_APPROVAL":
      return `${segment} contacts need your approval`;
    case "RULE_NEEDS_APPROVAL":
      return draft.rule
        ? `The “${draft.rule.name}” rule always asks you first`
        : "Its keyword rule always asks you first";
    case "LOW_CONFIDENCE":
      return `Low confidence (${formatPercent(draft.confidence)})`;
    case "MODEL_FLAGGED":
      return "The AI asked for a person to check this";
  }
}

/** Statuses where the card offers Send / Reject / Regenerate. */
export const ACTIONABLE_STATUSES: readonly DraftStatus[] = ["PENDING", "FAILED"];

/** Where to change whatever held a draft, as a link next to the hold reason. */
export function holdReasonFix(draft: {
  holdReason: DraftView["holdReason"];
  customer: Pick<DraftView["customer"], "segment">;
}): { label: string; to: string } | null {
  switch (draft.holdReason) {
    case "POLICY_NO_AUTOSEND":
    case "POLICY_NEEDS_APPROVAL":
      return {
        label: `${SEGMENT_LABEL[draft.customer.segment]} policy`,
        to: `/policies#policy-${draft.customer.segment}`
      };
    case "RULE_NEEDS_APPROVAL":
      return { label: "Keyword rules", to: "/rules" };
    case "LOW_CONFIDENCE":
    case "MODEL_FLAGGED":
      return { label: "Add facts", to: "/knowledge" };
    default:
      return null;
  }
}
