import assert from "node:assert/strict";
import test from "node:test";
import { SimpleRateLimiter } from "../../apps/server/src/demo/simulator";
import { DemoIgService } from "../../apps/server/src/services/ig";

test("SimpleRateLimiter allows `limit` hits per window per key", () => {
  let now = 0;
  const limiter = new SimpleRateLimiter(2, 1_000, () => now);

  limiter.check("a");
  limiter.check("a");
  assert.throws(() => limiter.check("a"), /Too many requests/);
  // Other visitors are unaffected.
  limiter.check("b");

  now = 1_000;
  limiter.check("a");
});

test("SimpleRateLimiter errors are 429s", () => {
  const limiter = new SimpleRateLimiter(0, 1_000);
  assert.throws(
    () => limiter.check("a"),
    (error: unknown) => (error as { statusCode?: number }).statusCode === 429
  );
});

test("DemoIgService pretends to send, with demo_ IDs the reset clears", async () => {
  const ig = new DemoIgService();
  const first = await ig.sendMessage();
  const second = await ig.sendMessage();
  assert.match(first.messageId, /^demo_out_/);
  assert.notEqual(first.messageId, second.messageId);
  assert.ok(first.latencyMs >= 0);
});
