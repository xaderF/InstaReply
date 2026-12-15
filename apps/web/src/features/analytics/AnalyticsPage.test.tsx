import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { AnalyticsSummary } from "../../api/types";
import { makeConsoleState } from "../../test/consoleState";
import { mockApi, renderWithApp } from "../../test/render";
import { AnalyticsPage } from "./AnalyticsPage";

/** Analytics, plus the live counts the "Right now" strip reads. */
function respond({ url }: { url: string }) {
  if (url.startsWith("/api/drafts/counts")) return { body: { pending: 3, failed: 1 } };
  if (url.startsWith("/api/app/state")) return { body: makeConsoleState() };
  return { body: SUMMARY };
}

const SUMMARY: AnalyticsSummary = {
  range: { from: "2026-12-04", to: "2026-12-05", tz: "UTC" },
  totals: { messages: 12, drafts: 10, automationRate: 0.6, sendErrorRate: 0.05 },
  daily: [
    { day: "2026-12-04", messages: 5, autoSent: 3, manualSent: 1 },
    { day: "2026-12-05", messages: 7, autoSent: 3, manualSent: 2 }
  ],
  outcomes: { autoSent: 6, approved: 2, edited: 1, rejected: 1, expired: 0, failed: 0, pending: 0 },
  sources: [
    { source: "RULE", count: 6 },
    { source: "LLM", count: 4 }
  ],
  intents: [{ intent: "pricing", count: 7 }],
  timeToReply: {
    auto: { p50: 4, p90: 6, count: 6 },
    manual: { p50: 720, p90: 3600, count: 3 }
  },
  llm: {
    calls: 4,
    failed: 0,
    inputTokens: 2000,
    outputTokens: 400,
    cacheReadTokens: 9000,
    cacheWriteTokens: 0,
    p50LatencyMs: 1200,
    estimatedCostUsd: null
  },
  topRules: [{ id: "rule_pricing", name: "Pricing", matches: 6 }],
  recentFailures: []
};

describe("Analytics page", () => {
  it("asks for the last 30 days in the browser's time zone and shows the headline numbers", async () => {
    const calls = mockApi(respond);
    renderWithApp(<AnalyticsPage />);

    expect(await screen.findByText("60%")).toBeInTheDocument();
    const replyTile = screen.getByText("Median reply time").parentElement!;
    expect(within(replyTile).getByText("12m")).toBeInTheDocument();
    expect(screen.getByText(/You: 12m · automatic: 4s/)).toBeInTheDocument();
    expect(screen.getByText(/set LLM_PRICE_\* for spend/)).toBeInTheDocument();

    const analyticsCall = calls.find((call) => call.url.startsWith("/api/analytics"))!;
    const params = new URL(analyticsCall.url, "http://x").searchParams;
    expect(params.get("tz")).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    const span = (Date.parse(params.get("to")!) - Date.parse(params.get("from")!)) / 86_400_000;
    expect(span).toBe(29);
  });

  it("ranks draft sources and has a table view of the daily chart", async () => {
    const user = userEvent.setup();
    mockApi(respond);
    renderWithApp(<AnalyticsPage />);

    const sources = await screen.findByRole("list", { name: "Draft sources" });
    expect(
      within(sources)
        .getAllByRole("listitem")
        .map((li) => li.getAttribute("aria-label"))
    ).toEqual(["Keyword rule: 6 (60%)", "AI draft: 4 (40%)"]);

    await user.click(screen.getByRole("button", { name: "Show table" }));
    const rows = screen
      .getAllByRole("row")
      .slice(1, 3)
      .map((row) => row.textContent);
    // day · messages · automatic · by you · no reply
    expect(rows[1]).toMatch(/Dec 5.*7.*3.*2.*2/);
  });

  it("shows live counts above the range-based numbers, linking to where you act on them", async () => {
    mockApi(respond);
    renderWithApp(<AnalyticsPage />);

    const strip = await screen.findByRole("region", { name: "Right now" });
    expect(await within(strip).findByText("3")).toBeInTheDocument();
    expect(within(strip).getByRole("link", { name: /Needs review/ })).toHaveAttribute(
      "href",
      "/inbox"
    );
    expect(within(strip).getByRole("link", { name: /Failed sends/ })).toHaveAttribute(
      "href",
      "/inbox?view=failed"
    );
    expect(await within(strip).findByText("12")).toBeInTheDocument();
    expect(within(strip).getByText("40 messages, all time")).toBeInTheDocument();
  });
});
