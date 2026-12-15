import { BusinessProfile, KnowledgeCategory, KnowledgeEntry, PrismaClient } from "@prisma/client";
import { FullTextKnowledgeRetriever, type KnowledgeRetriever } from "./knowledgeSearch";
import { neutralizeTags } from "./llmShared";

/**
 * The business knowledge base: the owner's facts go into the prompt. While they all fit in the
 * budget, every message gets the same context (which providers can cache). Past the budget, the
 * facts most relevant to the message are picked first by full-text search (knowledgeSearch.ts).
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
  /** Entries search put first for this message (only when not everything fits). */
  retrievedEntryIds?: string[];
};

const clean = (value: string | null | undefined) => neutralizeTags((value ?? "").trim());

/** Pure: builds the context from a profile and entries, enforcing the budget. */
export function buildBusinessContext(
  profile: ProfileFields | null,
  entries: EntryFields[],
  budgetChars = KNOWLEDGE_BUDGET_CHARS,
  /** Entry IDs to fit first, most relevant first; the rest follow in the usual order. */
  priorityIds: string[] = []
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

  const enabled = entries.filter((entry) => entry.enabled);
  const byCategoryOrder = CATEGORY_ORDER.flatMap((category) =>
    enabled
      .filter((entry) => entry.category === category)
      .sort((a, b) => a.title.localeCompare(b.title))
  );
  const byId = new Map(enabled.map((entry) => [entry.id, entry]));
  const prioritized = priorityIds
    .map((id) => byId.get(id))
    .filter((entry): entry is EntryFields => Boolean(entry));
  const candidates = [...new Set([...prioritized, ...byCategoryOrder])];

  // Choose what fits (priority first), then write it out grouped by category. Each entry's
  // cost includes its category heading the first time that category appears, so the text
  // written below is exactly as long as what was budgeted here.
  const lineFor = (entry: EntryFields) => `- ${clean(entry.title)}: ${clean(entry.content)}`;
  const headingFor = (category: KnowledgeCategory) => `\n## ${CATEGORY_HEADING[category]}`;
  const chosen = new Set<string>();
  const categoriesUsed = new Set<KnowledgeCategory>();
  const omitted: string[] = [];
  let planned = used;
  for (const entry of candidates) {
    const heading = categoriesUsed.has(entry.category) ? 0 : headingFor(entry.category).length + 1;
    const cost = lineFor(entry).length + 1 + heading;
    if (planned + cost > budgetChars) {
      omitted.push(entry.id);
      continue;
    }
    planned += cost;
    chosen.add(entry.id);
    categoriesUsed.add(entry.category);
  }

  const included: string[] = [];
  for (const category of CATEGORY_ORDER) {
    const inCategory = byCategoryOrder.filter(
      (entry) => entry.category === category && chosen.has(entry.id)
    );
    if (inCategory.length === 0) continue;
    add(headingFor(category));
    for (const entry of inCategory) {
      add(lineFor(entry));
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
  /**
   * The business context for the prompt. With `message`, and more facts than fit, the facts
   * most relevant to that message are chosen first.
   */
  getContext(message?: string): Promise<BusinessContext>;
}

/** How many search hits to put first. */
const RETRIEVE_LIMIT = 12;

type Loaded = { profile: ProfileFields | null; entries: EntryFields[]; full: BusinessContext };

/** Reads the profile and entries from the database, cached until invalidate() is called. */
export class KnowledgeService implements KnowledgeSource {
  private cache: Promise<Loaded> | null = null;
  private readonly retriever: KnowledgeRetriever;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly budgetChars = KNOWLEDGE_BUDGET_CHARS,
    retriever?: KnowledgeRetriever
  ) {
    this.retriever = retriever ?? new FullTextKnowledgeRetriever(prisma);
  }

  invalidate(): void {
    this.cache = null;
  }

  async getContext(message?: string): Promise<BusinessContext> {
    const loaded = await this.loadCached();
    // Everything fits: the same text for every message, so the provider's prompt cache hits.
    if (!message?.trim() || loaded.full.omittedEntryIds.length === 0) return loaded.full;

    const ranked = await this.retriever.rank(message, RETRIEVE_LIMIT);
    if (ranked.length === 0) return loaded.full;
    const priority = ranked.map((hit) => hit.id);
    return {
      ...buildBusinessContext(loaded.profile, loaded.entries, this.budgetChars, priority),
      retrievedEntryIds: priority
    };
  }

  private loadCached(): Promise<Loaded> {
    this.cache ??= this.load().catch((error: unknown) => {
      this.cache = null;
      throw error;
    });
    return this.cache;
  }

  private async load(): Promise<Loaded> {
    const [profile, entries] = await Promise.all([
      this.prisma.businessProfile.findFirst(),
      this.prisma.knowledgeEntry.findMany({ where: { enabled: true } })
    ]);
    return { profile, entries, full: buildBusinessContext(profile, entries, this.budgetChars) };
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
