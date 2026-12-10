import type { ReactNode } from "react";
import styles from "./AnalyticsPage.module.css";

/** label · value · optional note (the stat-tile contract). */
export function StatTile({
  label,
  value,
  note
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
}) {
  return (
    <div className={styles.tile}>
      <span className={styles.tileLabel}>{label}</span>
      <span className={styles.tileValue}>{value}</span>
      {note && <span className={styles.tileNote}>{note}</span>}
    </div>
  );
}
