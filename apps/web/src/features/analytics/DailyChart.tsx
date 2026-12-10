import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { AnalyticsSummary } from "../../api/types";
import { Button } from "../../components/ui";
import { formatCompact, shortDay } from "../../lib/format";
import styles from "./AnalyticsPage.module.css";

type Day = AnalyticsSummary["daily"][number];

const SERIES = [
  { key: "autoSent", label: "Sent automatically", color: "var(--viz-1)" },
  { key: "manualSent", label: "Sent by you", color: "var(--viz-2)" },
  { key: "rest", label: "No reply sent", color: "var(--viz-rest)" }
] as const;

const PLOT_HEIGHT = 200;
const X_AXIS = 28;
const Y_AXIS = 40;
const MAX_BAR = 24;
const GAP = 2;

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** A round step so the y-axis reads 0 / 5 / 10 rather than 0 / 3.5 / 7. */
function niceStep(max: number, ticks = 4): number {
  const raw = Math.max(1, max) / ticks;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? raw;
  return Math.max(1, step);
}

const segmentsOf = (day: Day) => ({
  autoSent: day.autoSent,
  manualSent: day.manualSent,
  rest: Math.max(0, day.messages - day.autoSent - day.manualSent)
});

/** Inbound messages per day, stacked by what happened to them. */
export function DailyChart({ days }: { days: Day[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);

  const plotWidth = Math.max(100, width - Y_AXIS);
  const max = Math.max(0, ...days.map((day) => day.messages));
  const step = niceStep(max);
  const top = Math.max(step, Math.ceil(max / step) * step);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const slot = plotWidth / Math.max(1, days.length);
  const barWidth = Math.max(2, Math.min(MAX_BAR, slot * 0.7));
  const y = (value: number) => PLOT_HEIGHT - (value / top) * PLOT_HEIGHT;
  const labelEvery = Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor(plotWidth / 70))));

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const delta = event.key === "ArrowLeft" ? -1 : 1;
    setActive((current) =>
      current === null ? days.length - 1 : Math.min(days.length - 1, Math.max(0, current + delta))
    );
  };

  const activeDay = active !== null ? days[active] : undefined;

  return (
    <figure className={styles.figure}>
      <figcaption className={styles.figureHeader}>
        <div>
          <h2 className={styles.figureTitle}>Messages per day</h2>
          <ul className={styles.legend} aria-label="Legend">
            {SERIES.map((series) => (
              <li key={series.key}>
                <span className={styles.swatch} style={{ background: series.color }} aria-hidden />
                {series.label}
              </li>
            ))}
          </ul>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setShowTable((value) => !value)}>
          {showTable ? "Show chart" : "Show table"}
        </Button>
      </figcaption>

      {showTable ? (
        <div className={styles.tableWrap}>
          <table>
            <thead>
              <tr>
                <th>Day</th>
                <th className={styles.num}>Messages</th>
                {SERIES.map((series) => (
                  <th key={series.key} className={styles.num}>
                    {series.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((day) => {
                const parts = segmentsOf(day);
                return (
                  <tr key={day.day}>
                    <td>{shortDay(day.day)}</td>
                    <td className={styles.num}>{day.messages}</td>
                    {SERIES.map((series) => (
                      <td key={series.key} className={styles.num}>
                        {parts[series.key]}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={ref} className={styles.plot}>
          <svg
            width={width}
            height={PLOT_HEIGHT + X_AXIS + 8}
            role="img"
            aria-label={`Messages per day, ${days.length} days. Use the arrow keys to read each day, or show the table.`}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onFocus={() => setActive((current) => current ?? days.length - 1)}
            onBlur={() => setActive(null)}
            onPointerLeave={() => setActive(null)}
          >
            <g transform="translate(0, 8)">
              {ticks.map((tick) => (
                <g key={tick}>
                  <line
                    x1={Y_AXIS}
                    x2={width}
                    y1={y(tick)}
                    y2={y(tick)}
                    stroke={tick === 0 ? "var(--viz-axis)" : "var(--viz-grid)"}
                    strokeWidth={1}
                  />
                  <text
                    x={Y_AXIS - 8}
                    y={y(tick)}
                    dy="0.32em"
                    textAnchor="end"
                    className={styles.tick}
                  >
                    {formatCompact(tick)}
                  </text>
                </g>
              ))}

              {days.map((day, index) => {
                const x = Y_AXIS + index * slot + (slot - barWidth) / 2;
                const parts = segmentsOf(day);
                const drawn = SERIES.filter((series) => parts[series.key] > 0);
                let base = 0;
                return (
                  <g key={day.day} opacity={active !== null && active !== index ? 0.55 : 1}>
                    {drawn.map((series, i) => {
                      const value = parts[series.key];
                      const y0 = y(base);
                      const y1 = y(base + value);
                      base += value;
                      // 2px surface gap between stacked segments; rounded data end on top only.
                      const height = Math.max(1, y0 - y1 - (i > 0 ? GAP : 0));
                      const isTop = i === drawn.length - 1;
                      const r = isTop ? Math.min(4, height, barWidth / 2) : 0;
                      const bottom = y0 - (i > 0 ? GAP : 0);
                      const path = [
                        `M${x},${bottom}`,
                        `V${bottom - height + r}`,
                        r ? `Q${x},${bottom - height} ${x + r},${bottom - height}` : "",
                        `H${x + barWidth - r}`,
                        r
                          ? `Q${x + barWidth},${bottom - height} ${x + barWidth},${bottom - height + r}`
                          : "",
                        `V${bottom}`,
                        "Z"
                      ].join(" ");
                      return <path key={series.key} d={path} fill={series.color} />;
                    })}
                    {/* The whole column slot is the hover target, not just the painted bar. */}
                    <rect
                      x={Y_AXIS + index * slot}
                      y={0}
                      width={slot}
                      height={PLOT_HEIGHT}
                      fill="transparent"
                      onPointerEnter={() => setActive(index)}
                    />
                    {index % labelEvery === 0 && (
                      <text
                        x={Y_AXIS + index * slot + slot / 2}
                        y={PLOT_HEIGHT + 18}
                        textAnchor="middle"
                        className={styles.tick}
                      >
                        {shortDay(day.day)}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>

          {activeDay && active !== null && (
            <div
              className={styles.chartTooltip}
              role="tooltip"
              style={{
                left: Math.min(width - 190, Math.max(0, Y_AXIS + active * slot + slot / 2 - 90))
              }}
            >
              <div className={styles.tooltipTitle}>
                {shortDay(activeDay.day)} · <strong>{activeDay.messages}</strong> messages
              </div>
              {SERIES.map((series) => (
                <div key={series.key} className={styles.tooltipRow}>
                  <span
                    className={styles.lineKey}
                    style={{ background: series.color }}
                    aria-hidden
                  />
                  <strong>{segmentsOf(activeDay)[series.key]}</strong>
                  <span className="muted">{series.label}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
