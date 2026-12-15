import { Link } from "react-router";
import { useConsoleState } from "../../api/console";
import { useDraftCounts } from "../../api/drafts";
import { ConnectionBadge } from "../../components/domain/badges";
import styles from "./NowStrip.module.css";

/** Live numbers that don't depend on the date range, each linking to where you act on them. */
export function NowStrip() {
  const counts = useDraftCounts();
  const state = useConsoleState();
  const stats = state.data?.stats;

  return (
    <section className={styles.strip} aria-label="Right now">
      <Link to="/inbox" className={styles.stat}>
        <span className={styles.label}>Needs review</span>
        <span className={styles.value}>{counts.data?.pending ?? "–"}</span>
        <span className={styles.hint}>Open the inbox →</span>
      </Link>
      <Link to="/inbox?view=failed" className={styles.stat}>
        <span className={styles.label}>Failed sends</span>
        <span className={styles.value}>{counts.data?.failed ?? "–"}</span>
        <span className={styles.hint}>Retry from the inbox →</span>
      </Link>
      <Link to="/conversations" className={styles.stat}>
        <span className={styles.label}>People who messaged</span>
        <span className={styles.value}>{stats?.customers ?? "–"}</span>
        <span className={styles.hint}>{stats ? `${stats.messages} messages, all time` : " "}</span>
      </Link>
      <Link to="/connection" className={styles.stat}>
        <span className={styles.label}>Instagram</span>
        <span className={styles.badge}>
          {state.data ? (
            <ConnectionBadge status={state.data.connection.status} demo={state.data.demo.enabled} />
          ) : (
            "–"
          )}
        </span>
        <span className={styles.hint}>
          {state.data?.connection.pageName ?? "Connection settings →"}
        </span>
      </Link>
    </section>
  );
}
