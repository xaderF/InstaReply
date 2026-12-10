import { BusinessProfile, KnowledgeCategory, KnowledgeEntry, PrismaClient } from "@prisma/client";
import { neutralizeTags } from "./llmShared";

/**
 * The business knowledge base (roadmap feature 3, phase A): the owner's facts go straight into
 * the prompt. A small business has a few dozen of them, so retrieval isn't needed yet.
 */

/** Roughly 2,000 tokens: plenty for a few dozen facts, small enough to keep calls cheap. */
export const KNOWLEDGE_BUDGET_CHARS = 8_000;

/** Prompt order: the facts customers ask about most come first, so they survive the budget. */
export const CATEGORY_ORDER: KnowledgeCategory[] = [
  KnowledgeCategory.PRICING,
  KnowledgeCategory.SHIPPING,
  KnowledgeCategory.POLICY,
  KnowledgeCategory.HOURS,
  KnowledgeCategory.FAQ,
  KnowledgeCategory.OTHER
];

const CATEGORY_HEADING: Record<KnowledgeCategory, string> = {
  PRICING: "Pricing",
  SHIPPING: "Shipping and delivery",
  POLICY: "Policies",
  HOURS: "Hours and availability",
  FAQ: "Frequently asked questions",
  OTHER: "Other"
};

export type ProfileFields = Pick<BusinessProfile, "name" | "description" | "tone" | "signOff">;
export type EntryFields = Pick<KnowledgeEntry, "id" | "title" | "content" | "category" | "enabled">;

export type BusinessContext = {
  /** What goes inside <business> in the prompt; empty when the owner hasn't written anything. */
  text: string;
  usedChars: number;
  budgetChars: number;
  includedEntryIds: string[];
  /** Enabled entries that didn't fit in the budget. */
  omittedEntryIds: string[];
};

const clean = (value: string | null | undefined) => neutralizeTags((value ?? "").trim());

/** Pure: builds the context from a profile and entries, enforcing the budget. */
export function buildBusinessContext(
  profile: ProfileFields | null,
  entries: EntryFields[],
  budgetChars = KNOWLEDGE_BUDGET_CHARS
): BusinessContext {
  const profileLines = [
    profile?.name.trim() && `Business name: ${clean(profile.name)}`,
    profile?.description?.trim() && `About: ${clean(profile.description)}`,
    profile?.tone?.trim() && `Tone of voice: ${clean(profile.tone)}`,
    profile?.signOff?.trim() && `End replies with: ${clean(profile.signOff)}`
  ].filter((line): line is string => Boolean(line));

  const parts: string[] = [];
  let used = 0;
  const add = (text: string) => {
    parts.push(text);
    used += text.length + 1;
  };

  if (profileLines.length > 0) add(profileLines.join("\n"));

  const included: string[] = [];
  const omitted: string[] = [];
  const enabled = entries.filter((entry) => entry.enabled);

  for (const category of CATEGORY_ORDER) {
    const inCategory = enabled
      .filter((entry) => entry.category === category)
      .sort((a, b) => a.title.localeCompare(b.title));
    let headingAdded = false;

    for (const entry of inCategory) {
      const heading = `\n## ${CATEGORY_HEADING[category]}`;
      const line = `- ${clean(entry.title)}: ${clean(entry.content)}`;
      const cost = line.length + 1 + (headingAdded ? 0 : heading.length + 1);
      if (used + cost > budgetChars) {
        omitted.push(entry.id);
        continue;
      }
      if (!headingAdded) {
        add(heading);
        headingAdded = true;
      }
      add(line);
      included.push(entry.id);
    }
  }

  const text = parts.join("\n").trim();
  return {
    text,
    usedChars: text.length,
    budgetChars,
    includedEntryIds: included,
    omittedEntryIds: omitted
  };
}

export interface KnowledgeSource {
  getContext(): Promise<BusinessContext>;
}

/** Reads the profile and entries from the database, cached until invalidate() is called. */
export class KnowledgeService implements KnowledgeSource {
  private cache: Promise<BusinessContext> | null = null;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly budgetChars = KNOWLEDGE_BUDGET_CHARS
  ) {}

  invalidate(): void {
    this.cache = null;
  }

  getContext(): Promise<BusinessContext> {
    this.cache ??= this.load().catch((error: unknown) => {
      this.cache = null;
      throw error;
    });
    return this.cache;
  }

  private async load(): Promise<BusinessContext> {
    const [profile, entries] = await Promise.all([
      this.prisma.businessProfile.findFirst(),
      this.prisma.knowledgeEntry.findMany({ where: { enabled: true } })
    ]);
    return buildBusinessContext(profile, entries, this.budgetChars);
  }
}

/** A fixed context, for tests. */
export function staticKnowledge(text = ""): KnowledgeSource {
  return {
    getContext: async () => ({
      text,
      usedChars: text.length,
      budgetChars: KNOWLEDGE_BUDGET_CHARS,
      includedEntryIds: [],
      omittedEntryIds: []
    })
  };
}
