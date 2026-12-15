import assert from "node:assert/strict";
import test from "node:test";
import type { JobHandlers } from "../../apps/server/src/queue/jobs";
import { retryDelayMs } from "../../apps/server/src/queue/jobs";
import { MemoryJobQueue } from "../../apps/server/src/queue/memoryQueue";
import type { ParsedWebhookJob } from "../../apps/server/src/types/meta";

const silentLogger = { info() {}, warn() {}, error() {} } as never;

const message = (id: string) => ({ messageId: id }) as ParsedWebhookJob;

async function until(check: () => boolean, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function handlers(onMessage: JobHandlers["webhook.message"]): JobHandlers {
  return { "webhook.message": onMessage, "connection.refreshToken": async () => {} };
}

test("retry delays back off and then level out", () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5, 9].map(retryDelayMs),
    [5_000, 30_000, 120_000, 600_000, 1_800_000, 1_800_000]
  );
});

test("the memory queue drops duplicate keys", async () => {
  const q = new MemoryJobQueue(silentLogger);
  const seen: string[] = [];
  q.start(handlers(async (job) => void seen.push(job.messageId)));

  await q.enqueue("webhook.message", message("a"), { dedupeKey: "a" });
  await q.enqueue("webhook.message", message("a"), { dedupeKey: "a" });
  await q.enqueue("webhook.message", message("b"));
  await until(() => seen.length === 2);
  assert.deepEqual(seen, ["a", "b"]);
});

test("the memory queue retries a failing job, up to its attempt limit", async () => {
  const q = new MemoryJobQueue(silentLogger, { retryDelayMs: () => 1 });
  const attempts: number[] = [];
  q.start(
    handlers(async (_job, context) => {
      attempts.push(context.attempt);
      throw new Error("nope");
    })
  );

  await q.enqueue("webhook.message", message("a"), { maxAttempts: 3 });
  await until(() => attempts.length === 3);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(attempts, [1, 2, 3]);
  await q.stop();
});
