import { useState } from "react";
import { formatCompact, formatPercent } from "../../lib/format";
import styles from "./AnalyticsPage.module.css";

export type RankedRow = { key: string; label: string; value: number };

/**
 * Ranked horizontal bars in one hue: name, bar, count per row, largest first. The count is
 * printed at the bar's end; the share of the total is in the hover/focus tooltip.
 */
export function RankedBars({ rows, label }: { rows: RankedRow[]; label: string }) {
  const [active, setActive] = useState<string | null>(null);
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const max = Math.max(1, ...rows.map((row) => row.value));

  if (rows.length === 0 || total === 0) return <p className="muted">Nothing in this range.</p>;

  return (
    <ul className={styles.ranked} aria-label={label}>
      {rows.map((row) => (
        <li
          key={row.key}
          className={styles.rankedRow}
          tabIndex={0}
          aria-label={`${row.label}: ${row.value} (${formatPercent(row.value / total)})`}
          data-active={active === row.key || undefined}
          onPointerEnter={() => setActive(row.key)}
          onPointerLeave={() => setActive(null)}
          onFocus={() => setActive(row.key)}
          onBlur={() => setActive(null)}
        >
          <span className={styles.rankedLabel}>{row.label}</span>
          <span className={styles.rankedTrack}>
            {row.value > 0 && (
              <span className={styles.rankedBar} style={{ width: `${(row.value / max) * 100}%` }} />
            )}
            {active === row.key && (
              <span className={styles.tooltip} role="tooltip">
                <strong>{formatPercent(row.value / total)}</strong> of {total}
              </span>
            )}
          </span>
          <span className={styles.rankedValue}>{formatCompact(row.value)}</span>
        </li>
      ))}
    </ul>
  );
}
