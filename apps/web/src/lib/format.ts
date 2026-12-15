const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "5m ago", "3h ago", "2d ago". */
export function timeAgo(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "never";
  const at = new Date(iso).getTime();
  if (Number.isNaN(at)) return "unknown";
  const diff = now - at;
  if (diff < MINUTE) return "just now";
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`;
  return `${Math.floor(diff / DAY)}d ago`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export type Countdown = {
  expired: boolean;
  /** Less than two hours left: worth drawing attention to. */
  urgent: boolean;
  label: string;
};

/** Time left in Meta's 24-hour reply window. */
export function countdown(expiresAt: string, now: number = Date.now()): Countdown {
  const left = new Date(expiresAt).getTime() - now;
  if (left <= 0) return { expired: true, urgent: true, label: "Reply window closed" };

  const hours = Math.floor(left / HOUR);
  const minutes = Math.floor((left % HOUR) / MINUTE);
  const label =
    hours > 0 ? `${hours}h ${minutes}m left to reply` : `${Math.max(1, minutes)}m left to reply`;
  return { expired: false, urgent: left < 2 * HOUR, label };
}

/** Instagram rejects messages longer than this. */
export const MAX_REPLY_LENGTH = 1000;

/** "4s", "12m", "1h 20m", "2d 3h": for reply times. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return "—";
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const minutes = Math.round(s / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}

/** 1,284 / 12.9K / 4.2M. */
export function formatCompact(value: number): string {
  return new Intl.NumberFormat(undefined, {
    notation: value >= 10_000 ? "compact" : "standard",
    maximumFractionDigits: 1
  }).format(value);
}

export function formatUsd(value: number): string {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: value < 1 ? 3 : 2,
    maximumFractionDigits: value < 1 ? 3 : 2
  }).format(value);
}

/** The browser's IANA time zone, e.g. "America/Toronto". */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** YYYY-MM-DD for `date` in `timeZone`. */
export function localDate(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** "Dec 5" for a YYYY-MM-DD day (no time zone shift: it's already a local date). */
export function shortDay(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC"
  });
}

/** Meta allows a standard reply until 24 hours after the customer's last message. */
export const REPLY_WINDOW_MS = 24 * HOUR;

export function replyWindowExpiresAt(lastInboundAt: string): string {
  return new Date(new Date(lastInboundAt).getTime() + REPLY_WINDOW_MS).toISOString();
}
