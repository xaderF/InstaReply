import { ContactSegment, PrismaClient, ReplyRule, RuleMatchMode } from "@prisma/client";
import { Intent, intentSchema, LlmDraft } from "../types/llm";

/**
 * Keyword rules: when a message matches, the rule's fixed reply is used instead of the AI.
 * Rules live in the database (managed in the console) and are cached in memory.
 */

export type RuleDefinition = Pick<
  ReplyRule,
  | "id"
  | "name"
  | "keywords"
  | "matchMode"
  | "intent"
  | "replyTemplate"
  | "confidence"
  | "priority"
  | "enabled"
  | "segments"
  | "requireApproval"
>;

export type RuleMatch = { rule: RuleDefinition; draft: LlmDraft };

export interface RulesService {
  /** The first enabled rule (by priority) that matches, or null. Doesn't record anything. */
  match(text: string, segment: ContactSegment): Promise<RuleMatch | null>;
  /** Count a match that was actually used for a draft. */
  recordMatch(ruleId: string, at?: Date): Promise<void>;
}

/** The rules migration 4_reply_rules seeds; kept here so tests can check the two agree. */
export const DEFAULT_RULES: RuleDefinition[] = [
  {
    id: "rule_pricing",
    name: "Pricing",
    keywords: ["price", "how much", "cost"],
    matchMode: RuleMatchMode.ANY,
    intent: "pricing",
    replyTemplate:
      "Thanks for reaching out. Our pricing depends on your needs. Share what you're looking for and I'll send the best option.",
    confidence: 0.95,
    priority: 1,
    enabled: true,
    segments: [],
    requireApproval: false
  },
  {
    id: "rule_refund",
    name: "Refunds and returns",
    keywords: ["refund", "return", "chargeback"],
    matchMode: RuleMatchMode.ANY,
    intent: "refund",
    replyTemplate:
      "I can help with refund support. Please share your order number and the issue, and we'll review it right away.",
    confidence: 0.9,
    priority: 2,
    enabled: true,
    segments: [],
    requireApproval: false
  },
  {
    id: "rule_shipping",
    name: "Shipping",
    keywords: ["shipping", "delivery", "tracking"],
    matchMode: RuleMatchMode.ANY,
    intent: "shipping",
    replyTemplate:
      "Happy to help with shipping updates. Send your order number and I'll check status and ETA for you.",
    confidence: 0.9,
    priority: 3,
    enabled: true,
    segments: [],
    requireApproval: false
  },
  {
    id: "rule_order",
    name: "Order support",
    keywords: ["order", "purchase", "invoice"],
    matchMode: RuleMatchMode.ANY,
    intent: "order_support",
    replyTemplate:
      "I can help with your order. Please share your order number and a short description of the issue.",
    confidence: 0.88,
    priority: 4,
    enabled: true,
    segments: [],
    requireApproval: false
  }
];

const patternCache = new Map<string, RegExp>();

/**
 * Whole-word, case-insensitive, so "cost" doesn't fire on "costume" or "order" on "border".
 * Common suffixes are allowed ("costs", "orders", "returned", "shipping").
 */
export function keywordPattern(keyword: string): RegExp {
  const key = keyword.trim().toLowerCase();
  let pattern = patternCache.get(key);
  if (!pattern) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    // Lookarounds rather than \\b, so keywords that end in a symbol ("c++") still match.
    pattern = new RegExp(`(?<!\\w)${escaped}(?:s|es|ed|ing)?(?!\\w)`, "i");
    patternCache.set(key, pattern);
  }
  return pattern;
}

export function ruleMatchesText(
  rule: Pick<RuleDefinition, "keywords" | "matchMode">,
  text: string
) {
  const keywords = rule.keywords.filter((keyword) => keyword.trim());
  if (keywords.length === 0) return false;
  const hit = (keyword: string) => keywordPattern(keyword).test(text);
  return rule.matchMode === RuleMatchMode.ALL ? keywords.every(hit) : keywords.some(hit);
}

function toIntent(value: string): Intent {
  const parsed = intentSchema.safeParse(value);
  return parsed.success ? parsed.data : "unknown";
}

/** Pure matching: the first enabled rule, in priority order, for this segment and text. */
export function findMatchingRule(
  rules: RuleDefinition[],
  text: string,
  segment: ContactSegment
): RuleMatch | null {
  const ordered = [...rules].sort((a, b) => a.priority - b.priority);
  for (const rule of ordered) {
    if (!rule.enabled) continue;
    if (rule.segments.length > 0 && !rule.segments.includes(segment)) continue;
    if (!ruleMatchesText(rule, text)) continue;
    return {
      rule,
      draft: {
        intent: toIntent(rule.intent),
        confidence: rule.confidence,
        reply: rule.replyTemplate,
        needs_human_approval: false
      }
    };
  }
  return null;
}

/** Rules from a fixed list: for tests and scripts. */
export class StaticRulesService implements RulesService {
  readonly recorded: string[] = [];
  constructor(private readonly rules: RuleDefinition[] = DEFAULT_RULES) {}

  async match(text: string, segment: ContactSegment) {
    return findMatchingRule(this.rules, text, segment);
  }

  async recordMatch(ruleId: string) {
    this.recorded.push(ruleId);
  }
}

/** Rules from the database, cached until a write calls invalidate(). */
export class DbRulesService implements RulesService {
  private cache: Promise<RuleDefinition[]> | null = null;

  constructor(private readonly prisma: PrismaClient) {}

  invalidate(): void {
    this.cache = null;
  }

  private load(): Promise<RuleDefinition[]> {
    this.cache ??= this.prisma.replyRule
      .findMany({ where: { enabled: true }, orderBy: [{ priority: "asc" }, { createdAt: "asc" }] })
      .catch((error: unknown) => {
        this.cache = null; // don't cache a failure
        throw error;
      });
    return this.cache;
  }

  async match(text: string, segment: ContactSegment) {
    return findMatchingRule(await this.load(), text, segment);
  }

  async recordMatch(ruleId: string, at = new Date()) {
    // Counters only: no need to refresh the cached rules for this.
    await this.prisma.replyRule.updateMany({
      where: { id: ruleId },
      data: { timesMatched: { increment: 1 }, lastMatchedAt: at }
    });
  }
}
