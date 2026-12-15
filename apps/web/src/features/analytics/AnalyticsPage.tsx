import { useMemo } from "react";
import { useSearchParams } from "react-router";
import { useAnalytics } from "../../api/analytics";
import type { AnalyticsSummary } from "../../api/types";
import { Card, ErrorState, PageHeader, SegmentedControl, Spinner } from "../../components/ui";
import {
  addDays,
  browserTimeZone,
  formatCompact,
  formatDateTime,
  formatDuration,
  formatPercent,
  formatUsd,
  localDate
} from "../../lib/format";
import { intentLabel, SOURCE_LABEL } from "../../lib/labels";
import { DailyChart } from "./DailyChart";
import { NowStrip } from "./NowStrip";
import { RankedBars } from "./RankedBars";
import { StatTile } from "./StatTile";
import styles from "./AnalyticsPage.module.css";
import viz from "./viz.module.css";

const RANGES = ["7", "30", "90"] as const;
type Range = (typeof RANGES)[number];

export function AnalyticsPage() {
  const [params, setParams] = useSearchParams();
  const days: Range = (RANGES as readonly string[]).includes(params.get("days") ?? "")
    ? (params.get("days") as Range)
    : "30";

  const range = useMemo(() => {
    const tz = browserTimeZone();
    const to = localDate(new Date(), tz);
    return { from: addDays(to, -(Number(days) - 1)), to, tz };
  }, [days]);
  const analytics = useAnalytics(range);

  return (
    <div className={viz.viz}>
      <PageHeader
        title="Analytics"
        description={`What the automation is doing. Days follow your time zone (${range.tz}).`}
      />

      <NowStrip />

      {/* One filter row, above everything it scopes. */}
      <div className={styles.filters}>
        <SegmentedControl<Range>
          label="Date range"
          value={days}
          onChange={(next) => setParams(next === "30" ? {} : { days: next })}
          options={[
            { value: "7", label: "Last 7 days" },
            { value: "30", label: "Last 30 days" },
            { value: "90", label: "Last 90 days" }
          ]}
        />
        {analytics.isFetching && !analytics.isPending && <Spinner size={14} label="Updating" />}
      </div>

      {analytics.isPending ? (
        <Spinner label="Loading analytics" />
      ) : analytics.isError ? (
        <ErrorState error={analytics.error} onRetry={() => analytics.refetch()} />
      ) : (
        // While a new range loads, keep the old one on screen, dimmed: no flash, no jump.
        <div className={styles.content} data-stale={analytics.isPlaceholderData || undefined}>
          <Summary data={analytics.data} />
        </div>
      )}
    </div>
  );
}

function Summary({ data }: { data: AnalyticsSummary }) {
  const { totals, outcomes, timeToReply, llm } = data;

  const outcomeRows = [
    { key: "autoSent", label: "Sent automatically", value: outcomes.autoSent },
    { key: "approved", label: "Approved as drafted", value: outcomes.approved },
    { key: "edited", label: "Edited, then sent", value: outcomes.edited },
    { key: "rejected", label: "Rejected", value: outcomes.rejected },
    { key: "pending", label: "Still waiting", value: outcomes.pending },
    { key: "expired", label: "Window closed", value: outcomes.expired },
    { key: "failed", label: "Send failed", value: outcomes.failed }
  ].sort((a, b) => b.value - a.value);

  return (
    <>
      <div className={styles.tiles}>
        <StatTile
          label="Messages"
          value={formatCompact(totals.messages)}
          note={`${totals.drafts} drafted`}
        />
        <StatTile
          label="Sent automatically"
          value={totals.automationRate === null ? "—" : formatPercent(totals.automationRate)}
          note="of drafts"
        />
        <StatTile
          label="Median reply time"
          value={formatDuration(timeToReply.manual.p50 ?? timeToReply.auto.p50)}
          note={
            timeToReply.manual.count > 0
              ? `You: ${formatDuration(timeToReply.manual.p50)} · automatic: ${formatDuration(timeToReply.auto.p50)}`
              : "All automatic"
          }
        />
        <StatTile
          label="Send errors"
          value={totals.sendErrorRate === null ? "—" : formatPercent(totals.sendErrorRate)}
          note="of attempts"
        />
        <StatTile
          label={llm.estimatedCostUsd === null ? "AI calls" : "AI spend"}
          value={
            llm.estimatedCostUsd === null
              ? formatCompact(llm.calls)
              : formatUsd(llm.estimatedCostUsd)
          }
          note={
            llm.estimatedCostUsd === null
              ? `${formatCompact(llm.inputTokens + llm.outputTokens)} tokens · set LLM_PRICE_* for spend`
              : `${formatCompact(llm.calls)} calls`
          }
        />
      </div>

      <Card>
        <DailyChart days={data.daily} />
      </Card>

      <div className={styles.grid}>
        <Card title="What happened to drafts">
          <RankedBars label="Draft outcomes" rows={outcomeRows} />
        </Card>
        <Card
          title="Where drafts came from"
          description="Rules and templates cost nothing; AI drafts are billed calls."
        >
          <RankedBars
            label="Draft sources"
            rows={data.sources.map((row) => ({
              key: row.source,
              label: SOURCE_LABEL[row.source],
              value: row.count
            }))}
          />
        </Card>
        <Card title="What customers ask about">
          <RankedBars
            label="Topics"
            rows={data.intents.map((row) => ({
              key: row.intent,
              label: intentLabel(row.intent),
              value: row.count
            }))}
          />
        </Card>
        <Card title="Busiest rules">
          <RankedBars
            label="Rule matches"
            rows={data.topRules.map((row) => ({
              key: row.id,
              label: row.name,
              value: row.matches
            }))}
          />
        </Card>
      </div>

      <div className={styles.grid}>
        <Card title="Reply times" flush>
          <table>
            <thead>
              <tr>
                <th>Sent</th>
                <th className={styles.num}>Replies</th>
                <th className={styles.num}>Median</th>
                <th className={styles.num}>90th percentile</th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ["Automatically", timeToReply.auto],
                  ["By you", timeToReply.manual]
                ] as const
              ).map(([label, stats]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td className={styles.num}>{stats.count}</td>
                  <td className={styles.num}>{formatDuration(stats.p50)}</td>
                  <td className={styles.num}>{formatDuration(stats.p90)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card title="AI usage" flush>
          <table>
            <tbody>
              <tr>
                <td>Calls</td>
                <td className={styles.num}>
                  {llm.calls}
                  {llm.failed > 0 && <span className="muted"> ({llm.failed} failed)</span>}
                </td>
              </tr>
              <tr>
                <td>Median latency</td>
                <td className={styles.num}>
                  {llm.p50LatencyMs === null ? "—" : `${(llm.p50LatencyMs / 1000).toFixed(1)}s`}
                </td>
              </tr>
              <tr>
                <td>Input / output tokens</td>
                <td className={styles.num}>
                  {formatCompact(llm.inputTokens)} / {formatCompact(llm.outputTokens)}
                </td>
              </tr>
              <tr>
                <td>Read from prompt cache</td>
                <td className={styles.num}>{formatCompact(llm.cacheReadTokens)}</td>
              </tr>
            </tbody>
          </table>
        </Card>
      </div>

      <Card title="Recent send failures" flush={data.recentFailures.length > 0}>
        {data.recentFailures.length === 0 ? (
          <p className="muted">None in this range.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Customer</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {data.recentFailures.map((failure) => (
                <tr key={`${failure.at}-${failure.customer}`}>
                  <td>{formatDateTime(failure.at)}</td>
                  <td>{failure.customer}</td>
                  <td>{failure.error ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
