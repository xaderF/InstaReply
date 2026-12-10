import { Prisma, PrismaClient } from "@prisma/client";
import { LlmPrices } from "../config/env";
import { ValidationError } from "../http/errors";
import type { AnalyticsQuery, AnalyticsSummary } from "../http/schemas";

/**
 * Analytics for the console (roadmap feature 6). Every number is computed in Postgres
 * (FILTER, percentile_cont, generate_series) instead of loading rows into JavaScript.
 *
 * Dates are local to the requested time zone: a message at 23:30 in Toronto counts on that
 * Toronto day, even though it's already the next day in UTC. Timestamps are stored as UTC
 * `timestamp` columns, so the conversions below never depend on the session's TimeZone.
 */

export const MAX_RANGE_DAYS = 366;
export const DEFAULT_RANGE_DAYS = 30;
const CACHE_MS = 60_000;

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Today's date in `tz`, as YYYY-MM-DD. */
export function localToday(tz: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export type ResolvedRange = { from: string; to: string; tz: string };

export function resolveRange(query: AnalyticsQuery, now = new Date()): ResolvedRange {
  const tz = query.tz;
  if (!isValidTimeZone(tz)) throw new ValidationError(`Unknown time zone "${tz}"`);
  const to = query.to ?? localToday(tz, now);
  const from = query.from ?? addDays(to, -(DEFAULT_RANGE_DAYS - 1));
  const span = daysBetween(from, to);
  if (span < 0) throw new ValidationError("`from` must be on or before `to`");
  if (span >= MAX_RANGE_DAYS) throw new ValidationError(`Pick at most ${MAX_RANGE_DAYS} days`);
  return { from, to, tz };
}

export function estimateCost(
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number },
  prices: LlmPrices | null
): number | null {
  if (!prices) return null;
  const usd =
    (tokens.input * prices.input +
      tokens.output * prices.output +
      tokens.cacheRead * prices.cacheRead +
      tokens.cacheWrite * prices.cacheWrite) /
    1_000_000;
  return Math.round(usd * 10_000) / 10_000;
}

const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null);

export class AnalyticsService {
  private readonly cache = new Map<string, { at: number; value: AnalyticsSummary }>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly prices: LlmPrices | null,
    private readonly now: () => Date = () => new Date()
  ) {}

  async summary(query: AnalyticsQuery): Promise<AnalyticsSummary> {
    const range = resolveRange(query, this.now());
    const key = `${range.from}|${range.to}|${range.tz}`;
    const hit = this.cache.get(key);
    if (hit && this.now().getTime() - hit.at < CACHE_MS) return hit.value;

    const value = await this.compute(range);
    this.cache.set(key, { at: this.now().getTime(), value });
    return value;
  }

  private async compute({ from, to, tz }: ResolvedRange): Promise<AnalyticsSummary> {
    const { prisma } = this;
    // Range bounds as UTC wall-clock timestamps, comparable with the stored columns.
    const start = Prisma.sql`((${from}::date)::timestamp AT TIME ZONE ${tz} AT TIME ZONE 'UTC')`;
    const end = Prisma.sql`(((${to}::date) + 1)::timestamp AT TIME ZONE ${tz} AT TIME ZONE 'UTC')`;
    const inRange = (column: Prisma.Sql) =>
      Prisma.sql`${column} >= ${start} AND ${column} < ${end}`;
    const localDay = (column: Prisma.Sql) =>
      Prisma.sql`((${column} AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::date`;

    const [daily, outcomes, sources, intents, timing, delivery, llm, topRules, failures] =
      await Promise.all([
        prisma.$queryRaw<
          Array<{ day: string; messages: number; autoSent: number; manualSent: number }>
        >`
          WITH days AS (
            SELECT generate_series(${from}::date, ${to}::date, interval '1 day')::date AS day
          ),
          inbound AS (
            SELECT ${localDay(Prisma.sql`m."receivedAt"`)} AS day, d.status
            FROM "Message" m
            LEFT JOIN "ReplyDraft" d ON d."messageId" = m.id
            WHERE m.direction = 'IN' AND ${inRange(Prisma.sql`m."receivedAt"`)}
          )
          SELECT to_char(days.day, 'YYYY-MM-DD') AS day,
            count(inbound.day)::int AS messages,
            count(inbound.day) FILTER (WHERE inbound.status = 'AUTO_SENT')::int AS "autoSent",
            count(inbound.day) FILTER (WHERE inbound.status = 'SENT')::int AS "manualSent"
          FROM days LEFT JOIN inbound ON inbound.day = days.day
          GROUP BY days.day ORDER BY days.day`,

        prisma.$queryRaw<Array<Record<string, number>>>`
          SELECT
            count(*) FILTER (WHERE status <> 'SUPERSEDED')::int AS total,
            count(*) FILTER (WHERE status = 'AUTO_SENT')::int AS "autoSent",
            count(*) FILTER (WHERE status = 'SENT' AND "finalText" IS NULL)::int AS approved,
            count(*) FILTER (WHERE status = 'SENT' AND "finalText" IS NOT NULL)::int AS edited,
            count(*) FILTER (WHERE status = 'REJECTED')::int AS rejected,
            count(*) FILTER (WHERE status = 'EXPIRED')::int AS expired,
            count(*) FILTER (WHERE status = 'FAILED')::int AS failed,
            count(*) FILTER (WHERE status IN ('PENDING', 'SENDING'))::int AS pending
          FROM "ReplyDraft" WHERE ${inRange(Prisma.sql`"createdAt"`)}`,

        prisma.$queryRaw<
          Array<{ source: AnalyticsSummary["sources"][number]["source"]; count: number }>
        >`
          SELECT source::text AS source, count(*)::int AS count
          FROM "ReplyDraft"
          WHERE status <> 'SUPERSEDED' AND ${inRange(Prisma.sql`"createdAt"`)}
          GROUP BY source ORDER BY count DESC, source`,

        prisma.$queryRaw<Array<{ intent: string; count: number }>>`
          SELECT intent, count(*)::int AS count
          FROM "ReplyDraft"
          WHERE status <> 'SUPERSEDED' AND ${inRange(Prisma.sql`"createdAt"`)}
          GROUP BY intent ORDER BY count DESC, intent LIMIT 8`,

        prisma.$queryRaw<Array<Record<string, number | null>>>`
          WITH replies AS (
            SELECT d.status, extract(epoch FROM o."receivedAt" - m."receivedAt")::float8 AS seconds
            FROM "ReplyDraft" d
            JOIN "Message" m ON m.id = d."messageId"
            JOIN "Message" o ON o.id = d."sentMessageId"
            WHERE d.status IN ('SENT', 'AUTO_SENT') AND ${inRange(Prisma.sql`m."receivedAt"`)}
          )
          SELECT
            percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds) FILTER (WHERE status = 'AUTO_SENT') AS "autoP50",
            percentile_cont(0.9) WITHIN GROUP (ORDER BY seconds) FILTER (WHERE status = 'AUTO_SENT') AS "autoP90",
            count(*) FILTER (WHERE status = 'AUTO_SENT')::int AS "autoCount",
            percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds) FILTER (WHERE status = 'SENT') AS "manualP50",
            percentile_cont(0.9) WITHIN GROUP (ORDER BY seconds) FILTER (WHERE status = 'SENT') AS "manualP90",
            count(*) FILTER (WHERE status = 'SENT')::int AS "manualCount"
          FROM replies`,

        prisma.$queryRaw<Array<{ sent: number; errors: number }>>`
          SELECT
            count(*) FILTER (WHERE status IN ('SENT', 'SENT_MANUAL'))::int AS sent,
            count(*) FILTER (WHERE status IN ('ERROR', 'ERROR_MANUAL'))::int AS errors
          FROM "DeliveryLog" WHERE ${inRange(Prisma.sql`"createdAt"`)}`,

        prisma.$queryRaw<Array<Record<string, number | null>>>`
          SELECT
            count(*)::int AS calls,
            count(*) FILTER (WHERE NOT ok)::int AS failed,
            coalesce(sum("inputTokens"), 0)::float8 AS "inputTokens",
            coalesce(sum("outputTokens"), 0)::float8 AS "outputTokens",
            coalesce(sum("cacheReadTokens"), 0)::float8 AS "cacheReadTokens",
            coalesce(sum("cacheWriteTokens"), 0)::float8 AS "cacheWriteTokens",
            percentile_cont(0.5) WITHIN GROUP (ORDER BY "latencyMs") AS "p50LatencyMs"
          FROM "LlmCall" WHERE ${inRange(Prisma.sql`"createdAt"`)}`,

        prisma.$queryRaw<Array<{ id: string; name: string; matches: number }>>`
          SELECT r.id, r.name, count(*)::int AS matches
          FROM "ReplyDraft" d JOIN "ReplyRule" r ON r.id = d."ruleId"
          WHERE ${inRange(Prisma.sql`d."createdAt"`)}
          GROUP BY r.id, r.name ORDER BY matches DESC, r.name LIMIT 5`,

        prisma.$queryRaw<Array<{ at: Date; customer: string; error: string | null }>>`
          SELECT l."createdAt" AS at, m."senderIgId" AS customer, l.error
          FROM "DeliveryLog" l JOIN "Message" m ON m.id = l."messageId"
          WHERE l.status IN ('ERROR', 'ERROR_MANUAL') AND ${inRange(Prisma.sql`l."createdAt"`)}
          ORDER BY l."createdAt" DESC LIMIT 5`
      ]);

    const o = outcomes[0];
    const t = timing[0];
    const d = delivery[0];
    const l = llm[0];
    const num = (value: number | null | undefined) => Number(value ?? 0);

    return {
      range: { from, to, tz },
      totals: {
        messages: daily.reduce((sum, day) => sum + day.messages, 0),
        drafts: num(o.total),
        automationRate: ratio(num(o.autoSent), num(o.total)),
        sendErrorRate: ratio(d.errors, d.sent + d.errors)
      },
      daily,
      outcomes: {
        autoSent: num(o.autoSent),
        approved: num(o.approved),
        edited: num(o.edited),
        rejected: num(o.rejected),
        expired: num(o.expired),
        failed: num(o.failed),
        pending: num(o.pending)
      },
      sources,
      intents,
      timeToReply: {
        auto: { p50: t.autoP50 ?? null, p90: t.autoP90 ?? null, count: num(t.autoCount) },
        manual: { p50: t.manualP50 ?? null, p90: t.manualP90 ?? null, count: num(t.manualCount) }
      },
      llm: {
        calls: num(l.calls),
        failed: num(l.failed),
        inputTokens: num(l.inputTokens),
        outputTokens: num(l.outputTokens),
        cacheReadTokens: num(l.cacheReadTokens),
        cacheWriteTokens: num(l.cacheWriteTokens),
        p50LatencyMs: l.p50LatencyMs ?? null,
        estimatedCostUsd: estimateCost(
          {
            input: num(l.inputTokens),
            output: num(l.outputTokens),
            cacheRead: num(l.cacheReadTokens),
            cacheWrite: num(l.cacheWriteTokens)
          },
          this.prices
        )
      },
      topRules,
      recentFailures: failures.map((f) => ({
        at: f.at.toISOString(),
        customer: f.customer,
        error: f.error
      }))
    };
  }
}
