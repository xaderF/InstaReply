import { describe, expect, it } from "vitest";
import { countdown, formatPercent, timeAgo } from "./format";

const NOW = Date.parse("2026-12-09T12:00:00Z");
const at = (msAgo: number) => new Date(NOW - msAgo).toISOString();

describe("timeAgo", () => {
  it("rounds down to the largest unit", () => {
    expect(timeAgo(at(10_000), NOW)).toBe("just now");
    expect(timeAgo(at(5 * 60_000), NOW)).toBe("5m ago");
    expect(timeAgo(at(3 * 3_600_000 + 59 * 60_000), NOW)).toBe("3h ago");
    expect(timeAgo(at(2 * 86_400_000), NOW)).toBe("2d ago");
  });

  it("handles missing and invalid dates", () => {
    expect(timeAgo(null, NOW)).toBe("never");
    expect(timeAgo("not a date", NOW)).toBe("unknown");
  });
});

describe("countdown", () => {
  const inFuture = (ms: number) => new Date(NOW + ms).toISOString();

  it("shows hours and minutes, and is urgent under two hours", () => {
    expect(countdown(inFuture(5 * 3_600_000 + 30 * 60_000), NOW)).toEqual({
      expired: false,
      urgent: false,
      label: "5h 30m left to reply"
    });
    expect(countdown(inFuture(90 * 60_000), NOW)).toMatchObject({
      urgent: true,
      label: "1h 30m left to reply"
    });
    expect(countdown(inFuture(20_000), NOW).label).toBe("1m left to reply");
  });

  it("is expired once the window has passed", () => {
    expect(countdown(inFuture(-1), NOW)).toMatchObject({
      expired: true,
      label: "Reply window closed"
    });
  });
});

it("formatPercent rounds", () => {
  expect(formatPercent(0.826)).toBe("83%");
});
