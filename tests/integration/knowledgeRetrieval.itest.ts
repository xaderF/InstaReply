import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { buildBusinessContext, KnowledgeService } from "../../apps/server/src/services/knowledge";
import { FullTextKnowledgeRetriever } from "../../apps/server/src/services/knowledgeSearch";
import {
  EVAL_FACTS,
  EVAL_QUESTIONS,
  meanReciprocalRank,
  recallAtK
} from "../eval/knowledgeEvalSet";
import { createTestPrisma, resetDatabase } from "./db";

const prisma = createTestPrisma();
const keyById = new Map<string, string>();
const idByKey = new Map<string, string>();

before(async () => {
  await resetDatabase(prisma);
  for (const fact of EVAL_FACTS) {
    const { key, ...data } = fact;
    const row = await prisma.knowledgeEntry.create({ data });
    keyById.set(row.id, key);
    idByKey.set(key, row.id);
  }
});
after(() => prisma.$disconnect());

/** A budget that fits about a third of the eval facts, like an outgrown knowledge base. */
const SMALL_BUDGET = 1_200;

test("search finds the answering fact for real customer questions (recall@3 ≥ 0.9, MRR ≥ 0.8)", async () => {
  const retriever = new FullTextKnowledgeRetriever(prisma);
  const ranked = await Promise.all(
    EVAL_QUESTIONS.map(async (q) =>
      (await retriever.rank(q.text, 10)).map((hit) => keyById.get(hit.id) ?? "?")
    )
  );

  const misses = EVAL_QUESTIONS.filter(
    (q, i) => !ranked[i].slice(0, 3).some((k) => q.answers.includes(k))
  );
  const recall3 = recallAtK(ranked, EVAL_QUESTIONS, 3);
  const mrr = meanReciprocalRank(ranked, EVAL_QUESTIONS);
  assert.ok(
    recall3 >= 0.9,
    `recall@3 ${recall3.toFixed(2)}; missed: ${misses.map((q) => q.text).join(" | ")}`
  );
  assert.ok(mrr >= 0.8, `MRR ${mrr.toFixed(2)}`);
});

test("with retrieval, the answer makes it into an over-budget prompt far more often", async () => {
  const entries = await prisma.knowledgeEntry.findMany();
  const service = new KnowledgeService(prisma, SMALL_BUDGET);
  const baseline = buildBusinessContext(null, entries, SMALL_BUDGET);
  assert.ok(
    baseline.omittedEntryIds.length > EVAL_FACTS.length / 2,
    "the eval needs an over-full budget"
  );

  let withSearch = 0;
  let without = 0;
  for (const q of EVAL_QUESTIONS) {
    const answerIds = q.answers.map((key) => idByKey.get(key));
    const context = await service.getContext(q.text);
    if (answerIds.some((id) => context.includedEntryIds.includes(id!))) withSearch += 1;
    if (answerIds.some((id) => baseline.includedEntryIds.includes(id!))) without += 1;
  }

  const rate = withSearch / EVAL_QUESTIONS.length;
  assert.ok(rate >= 0.9, `answer in prompt for ${(rate * 100).toFixed(0)}% of questions`);
  assert.ok(withSearch > without * 1.5, `with search ${withSearch}, without ${without}`);
});

test("small knowledge bases skip search and send the same (cacheable) context every time", async () => {
  let searches = 0;
  const service = new KnowledgeService(prisma, 100_000, {
    rank: async () => {
      searches += 1;
      return [];
    }
  });
  const a = await service.getContext("how much is the tote?");
  const b = await service.getContext("do you ship to the UK?");
  assert.equal(searches, 0);
  assert.equal(a.text, b.text);
  assert.equal(a.omittedEntryIds.length, 0);
});

test("the context never exceeds its budget, even with search choosing first", async () => {
  const service = new KnowledgeService(prisma, SMALL_BUDGET);
  for (const q of EVAL_QUESTIONS) {
    const context = await service.getContext(q.text);
    assert.ok(context.text.length <= SMALL_BUDGET, `${context.text.length} > ${SMALL_BUDGET}`);
  }
});

test("messages with only stopwords, or nothing searchable, fall back gracefully", async () => {
  const retriever = new FullTextKnowledgeRetriever(prisma);
  assert.deepEqual(await retriever.rank("is it the?", 5), []);
  assert.deepEqual(await retriever.rank("   ", 5), []);
  assert.deepEqual(await retriever.rank("!!! :) ???", 5), []);
});
