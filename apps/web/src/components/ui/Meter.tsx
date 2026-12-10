import styles from "./Meter.module.css";

/** A horizontal fill bar for "how much of a budget is used". */
export function Meter({
  value,
  max,
  label,
  warn = 0.85
}: {
  value: number;
  max: number;
  label: string;
  /** Fraction above which the bar turns amber. */
  warn?: number;
}) {
  const fraction = max > 0 ? Math.min(1, value / max) : 0;
  const tone = fraction >= 1 ? "full" : fraction >= warn ? "warn" : "ok";
  return (
    <div
      className={styles.track}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
    >
      <div className={`${styles.fill} ${styles[tone]}`} style={{ width: `${fraction * 100}%` }} />
    </div>
  );
}
