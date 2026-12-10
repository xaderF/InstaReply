import assert from "node:assert/strict";
import test from "node:test";
import { ValidationError } from "../../apps/server/src/http/errors";
import {
  estimateCost,
  isValidTimeZone,
  localToday,
  resolveRange
} from "../../apps/server/src/services/analytics";

test("time zones are validated", () => {
  assert.equal(isValidTimeZone("America/Toronto"), true);
  assert.equal(isValidTimeZone("UTC"), true);
  assert.equal(isValidTimeZone("Mars/Olympus_Mons"), false);
  assert.throws(() => resolveRange({ tz: "nope" }), ValidationError);
});

test("'today' depends on the time zone", () => {
  const lateEvening = new Date("2026-12-10T03:30:00Z"); // 22:30 on Dec 9 in Toronto
  assert.equal(localToday("UTC", lateEvening), "2026-12-10");
  assert.equal(localToday("America/Toronto", lateEvening), "2026-12-09");
});

test("the default range is the last 30 days, ending today in the given zone", () => {
  const now = new Date("2026-12-10T03:30:00Z");
  assert.deepEqual(resolveRange({ tz: "America/Toronto" }, now), {
    from: "2026-11-10",
    to: "2026-12-09",
    tz: "America/Toronto"
  });
});

test("ranges must be ordered and at most a year", () => {
  assert.throws(
    () => resolveRange({ tz: "UTC", from: "2026-02-01", to: "2026-01-01" }),
    /on or before/
  );
  assert.throws(() => resolveRange({ tz: "UTC", from: "2025-01-01", to: "2026-12-31" }), /at most/);
  assert.deepEqual(resolveRange({ tz: "UTC", from: "2026-12-01", to: "2026-12-01" }), {
    from: "2026-12-01",
    to: "2026-12-01",
    tz: "UTC"
  });
});

test("cost is only estimated when prices are configured", () => {
  const tokens = { input: 2_000_000, output: 500_000, cacheRead: 1_000_000, cacheWrite: 0 };
  assert.equal(estimateCost(tokens, null), null);
  assert.equal(
    estimateCost(tokens, { input: 1, output: 4, cacheRead: 0.1, cacheWrite: 1.25 }),
    2 + 2 + 0.1
  );
});
