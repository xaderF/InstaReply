import { Prisma, PrismaClient } from "@prisma/client";

export type RankedEntry = { id: string; rank: number };

/** Finds the knowledge facts most relevant to a customer message. */
export interface KnowledgeRetriever {
  rank(query: string, limit: number): Promise<RankedEntry[]>;
}

/**
 * Postgres full-text search (English stemming: "shipping" matches "ship"). Titles weigh more
 * than content. Words are OR-ed, not AND-ed, so a fact matches when it shares any meaningful
 * word with the message, and facts sharing more words (or rarer ones) rank higher.
 *
 * The tsvector expression must stay identical to the index in migration 8_knowledge_search.
 */
export class FullTextKnowledgeRetriever implements KnowledgeRetriever {
  constructor(private readonly prisma: PrismaClient) {}

  async rank(query: string, limit: number): Promise<RankedEntry[]> {
    const text = query.trim().slice(0, 1_000);
    if (!text) return [];
    const rows = await this.prisma.$queryRaw<Array<{ id: string; rank: number }>>(Prisma.sql`
      WITH q AS (
        SELECT to_tsquery('english', replace(plainto_tsquery('english', ${text})::text, ' & ', ' | ')) AS query
      )
      SELECT e."id", ts_rank_cd(
        setweight(to_tsvector('english', e."title"), 'A') || setweight(to_tsvector('english', e."content"), 'B'),
        q.query
      )::float8 AS rank
      FROM "KnowledgeEntry" e, q
      WHERE e."enabled"
        AND numnode(q.query) > 0
        AND (setweight(to_tsvector('english', e."title"), 'A') || setweight(to_tsvector('english', e."content"), 'B')) @@ q.query
      ORDER BY rank DESC, e."title"
      LIMIT ${limit}`);
    return rows.map((row) => ({ id: row.id, rank: Number(row.rank) }));
  }
}
