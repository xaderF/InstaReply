import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { Prisma } from "@prisma/client";
import Fastify from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { registerErrorHandler } from "../../apps/server/src/http/errorHandler";
import type { JobHandlers } from "../../apps/server/src/queue/jobs";
import { PostgresJobQueue } from "../../apps/server/src/queue/postgresQueue";
import { registerJobRoutes } from "../../apps/server/src/routes/jobs";
import type { ParsedWebhookJob } from "../../apps/server/src/types/meta";
import { createTestPrisma, resetDatabase } from "./db";

const prisma = createTestPrisma();
const silentLogger = { info() {}, warn() {}, error() {} } as never;

beforeEach(() => resetDatabase(prisma));
after(() => prisma.$disconnect());

/** A clock the test moves by hand, so retries become due without waiting. */
function clock(start = new Date("2026-12-01T12:00:00Z")) {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    advance: (ms: number) => {
      current += ms;
    }
  };
}

function message(id: string, text = "hi"): ParsedWebhookJob {
  return {
    messageId: id,
    senderId: "customer_1",
    text,
    timestamp: Date.now(),
    threadId: "thread_1",
    isEcho: false,
    isFromSelfOrSystem: false,
    rawPayload: {}
  };
}

const asJson = (value: ParsedWebhookJob) => value as unknown as Prisma.InputJsonValue;

function handlers(onMessage: (job: ParsedWebhookJob) => Promise<void>): JobHandlers {
  return { "webhook.message": onMessage, "connection.refreshToken": async () => {} };
}

async function until(check: () => Promise<boolean> | boolean, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Timed out");
}

const started: PostgresJobQueue[] = [];
function queue(options: ConstructorParameters<typeof PostgresJobQueue>[2] = {}) {
  const q = new PostgresJobQueue(prisma, silentLogger, { pollIntervalMs: 25, ...options });
  started.push(q);
  return q;
}
// Queues from one test must not keep polling (and taking jobs) in the next.
afterEach(async () => {
  await Promise.all(started.splice(0).map((q) => q.stop()));
});

test("a job is stored before enqueue resolves, then runs and is marked DONE", async () => {
  const q = queue();
  const seen: string[] = [];
  await q.enqueue("webhook.message", message("m1"));
  assert.equal(await prisma.job.count({ where: { status: "QUEUED" } }), 1);

  q.start(handlers(async (job) => void seen.push(job.messageId)));
  await until(async () => (await prisma.job.count({ where: { status: "DONE" } })) === 1);
  assert.deepEqual(seen, ["m1"]);
  const job = await prisma.job.findFirstOrThrow();
  assert.equal(job.attempts, 1);
  assert.ok(job.finishedAt);
});

test("a dedupe key stores a job once, even if enqueued again after it finished", async () => {
  const q = queue();
  const seen: string[] = [];
  q.start(handlers(async (job) => void seen.push(job.messageId)));

  await q.enqueue("webhook.message", message("m1"), { dedupeKey: "msg:m1" });
  await q.enqueue("webhook.message", message("m1"), { dedupeKey: "msg:m1" });
  await until(async () => (await prisma.job.count({ where: { status: "DONE" } })) === 1);
  await q.enqueue("webhook.message", message("m1"), { dedupeKey: "msg:m1" });

  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await prisma.job.count(), 1);
  assert.deepEqual(seen, ["m1"]);
});

test("a failing job is retried with backoff, then marked DEAD with its error", async () => {
  const time = clock();
  const q = queue({ now: time.now });
  let calls = 0;
  q.start(
    handlers(async () => {
      calls += 1;
      throw new Error(`database hiccup ${calls}`);
    })
  );
  await q.enqueue("webhook.message", message("m1"), { maxAttempts: 3 });

  await until(async () => (await prisma.job.findFirst())?.attempts === 1 && calls === 1);
  await until(async () => (await prisma.job.findFirst())?.status === "QUEUED");
  let job = await prisma.job.findFirstOrThrow();
  assert.equal(job.lastError, "database hiccup 1");
  assert.equal(job.runAt.getTime(), time.now().getTime() + 5_000, "first retry after 5s");

  // Not due yet: nothing happens.
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(calls, 1);

  time.advance(5_000);
  await until(() => calls === 2);
  await until(async () => (await prisma.job.findFirst())?.status === "QUEUED");
  job = await prisma.job.findFirstOrThrow();
  assert.equal(job.runAt.getTime(), time.now().getTime() + 30_000, "then after 30s");

  time.advance(30_000);
  await until(async () => (await prisma.job.findFirst())?.status === "DEAD");
  job = await prisma.job.findFirstOrThrow();
  assert.equal(calls, 3);
  assert.equal(job.attempts, 3);
  assert.equal(job.lastError, "database hiccup 3");
});

test("two workers sharing the table run every job exactly once", async () => {
  const runs = new Map<string, number>();
  const work = handlers(async (job) => {
    runs.set(job.messageId, (runs.get(job.messageId) ?? 0) + 1);
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  const a = queue({ concurrency: 3 });
  const b = queue({ concurrency: 3 });
  for (let i = 0; i < 30; i += 1) await a.enqueue("webhook.message", message(`m${i}`));

  a.start(work);
  b.start(work);
  await until(async () => (await prisma.job.count({ where: { status: "DONE" } })) === 30, 10_000);

  assert.equal(runs.size, 30);
  assert.ok([...runs.values()].every((count) => count === 1));
});

test("a job left RUNNING by a worker that died is picked up again", async () => {
  const time = clock();
  await prisma.job.create({
    data: {
      name: "webhook.message",
      payload: asJson(message("m1")),
      status: "RUNNING",
      attempts: 1,
      runAt: new Date(time.now().getTime() - 20 * 60_000),
      lockedAt: new Date(time.now().getTime() - 10 * 60_000)
    }
  });
  const seen: string[] = [];
  queue({ now: time.now }).start(handlers(async (job) => void seen.push(job.messageId)));

  await until(() => seen.length === 1);
  await until(async () => (await prisma.job.findFirst())?.status === "DONE");
  assert.equal((await prisma.job.findFirstOrThrow()).attempts, 2);
});

test("stop() waits for the running job to finish", async () => {
  const q = queue();
  let finished = false;
  let began = false;
  q.start(
    handlers(async () => {
      began = true;
      await new Promise((resolve) => setTimeout(resolve, 150));
      finished = true;
    })
  );
  await q.enqueue("webhook.message", message("m1"));
  await until(() => began);

  await q.stop();
  assert.equal(finished, true);
});

test("the jobs API lists failed jobs in plain English and retries them", async () => {
  await prisma.contact.create({ data: { senderIgId: "customer_1", username: "maya" } });
  const dead = await prisma.job.create({
    data: {
      name: "webhook.message",
      payload: asJson(message("m1", "Do you ship to Canada?")),
      status: "DEAD",
      attempts: 5,
      runAt: new Date(),
      finishedAt: new Date(),
      lastError: "connection refused"
    }
  });
  await prisma.job.create({
    data: { name: "connection.refreshToken", payload: {}, attempts: 2, runAt: new Date() }
  });
  await prisma.job.create({
    data: { name: "connection.refreshToken", payload: {}, runAt: new Date() }
  });

  const app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandler(app);
  registerJobRoutes(app, { prisma, driver: "postgres" });

  const summary = (await app.inject({ method: "GET", url: "/api/jobs" })).json();
  assert.deepEqual(summary.counts, { queued: 1, running: 0, retrying: 1, dead: 1 });
  assert.equal(summary.dead.length, 1);
  assert.equal(summary.dead[0].label, "Message from @maya: “Do you ship to Canada?”");
  assert.equal(summary.dead[0].lastError, "connection refused");

  const retried = await app.inject({ method: "POST", url: `/api/jobs/${dead.id}/retry` });
  assert.equal(retried.statusCode, 200);
  const after = await prisma.job.findUniqueOrThrow({ where: { id: dead.id } });
  assert.equal(after.status, "QUEUED");
  assert.equal(after.attempts, 0);

  const again = await app.inject({ method: "POST", url: `/api/jobs/${dead.id}/retry` });
  assert.equal(again.statusCode, 409);
  const missing = await app.inject({ method: "POST", url: "/api/jobs/nope/retry" });
  assert.equal(missing.statusCode, 404);
  await app.close();
});
