/**
 * Knowledge retrieval report: npm run eval:knowledge
 *
 * Loads the eval set (tests/eval/knowledgeEvalSet.ts) into the local test database, runs every
 * question through search, and prints recall@k, MRR, how often the answer reaches an
 * over-budget prompt with and without search, and the misses. Uses TEST_DATABASE_URL
 * (localhost only: it empties the database).
 */
import { buildBusinessContext, KnowledgeService } from "../../apps/server/src/services/knowledge";
import { FullTextKnowledgeRetriever } from "../../apps/server/src/services/knowledgeSearch";
import { createTestPrisma, resetDatabase } from "../../tests/integration/db";
import {
  EVAL_FACTS,
  EVAL_QUESTIONS,
  meanReciprocalRank,
  recallAtK
} from "../../tests/eval/knowledgeEvalSet";

const BUDGET = 1_200;

async function main(): Promise<void> {
  const prisma = createTestPrisma();
  try {
    await resetDatabase(prisma);
    const keyById = new Map<string, string>();
    for (const { key, ...data } of EVAL_FACTS) {
      keyById.set((await prisma.knowledgeEntry.create({ data })).id, key);
    }

    const retriever = new FullTextKnowledgeRetriever(prisma);
    const service = new KnowledgeService(prisma, BUDGET, retriever);
    const baseline = buildBusinessContext(null, await prisma.knowledgeEntry.findMany(), BUDGET);
    const ranked: string[][] = [];
    let inPrompt = 0;
    let inBaseline = 0;
    const misses: string[] = [];

    for (const q of EVAL_QUESTIONS) {
      const keys = (await retriever.rank(q.text, 10)).map((hit) => keyById.get(hit.id) ?? "?");
      ranked.push(keys);
      const context = await service.getContext(q.text);
      const included = (ids: string[]) => ids.some((id) => q.answers.includes(keyById.get(id)!));
      if (included(context.includedEntryIds)) inPrompt += 1;
      if (included(baseline.includedEntryIds)) inBaseline += 1;
      if (!keys.slice(0, 3).some((k) => q.answers.includes(k))) {
        misses.push(
          `  "${q.text}" → expected ${q.answers.join("/")}, got ${keys.slice(0, 3).join(", ") || "nothing"}`
        );
      }
    }

    const pct = (n: number) => `${(n * 100).toFixed(0)}%`;
    const n = EVAL_QUESTIONS.length;
    console.log(`Knowledge retrieval eval: ${EVAL_FACTS.length} facts, ${n} questions\n`);
    console.log(`recall@1   ${pct(recallAtK(ranked, EVAL_QUESTIONS, 1))}`);
    console.log(`recall@3   ${pct(recallAtK(ranked, EVAL_QUESTIONS, 3))}`);
    console.log(`recall@5   ${pct(recallAtK(ranked, EVAL_QUESTIONS, 5))}`);
    console.log(`MRR        ${meanReciprocalRank(ranked, EVAL_QUESTIONS).toFixed(2)}`);
    console.log(
      `\nAnswer in a ${BUDGET}-character prompt (fits ${baseline.includedEntryIds.length}/${EVAL_FACTS.length} facts):`
    );
    console.log(`  without search  ${pct(inBaseline / n)}`);
    console.log(`  with search     ${pct(inPrompt / n)}`);
    console.log(
      misses.length ? `\nMissed in the top 3:\n${misses.join("\n")}` : "\nNo misses in the top 3."
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
