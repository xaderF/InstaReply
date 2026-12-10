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
