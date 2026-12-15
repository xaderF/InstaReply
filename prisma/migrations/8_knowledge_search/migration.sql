-- Full-text search over knowledge facts, used to pick the most relevant ones for a message once
-- they no longer all fit in the prompt. An expression index, so Prisma's schema needs no column;
-- the query in services/knowledgeSearch.ts must use exactly this expression to hit it.
CREATE INDEX "KnowledgeEntry_search_idx" ON "KnowledgeEntry" USING GIN (
  (setweight(to_tsvector('english', "title"), 'A') || setweight(to_tsvector('english', "content"), 'B'))
);
