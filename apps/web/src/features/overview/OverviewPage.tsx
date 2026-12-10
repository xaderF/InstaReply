import { Link } from "react-router";
import { useConsoleState } from "../../api/console";
import { useDraftCounts } from "../../api/drafts";
import { Avatar } from "../../components/domain/Avatar";
import { ConnectionBadge, SegmentBadge } from "../../components/domain/badges";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../components/ui";
import { formatDateTime, timeAgo } from "../../lib/format";
import { useNow } from "../../lib/useNow";
import styles from "./OverviewPage.module.css";

export function OverviewPage() {
  const state = useConsoleState();
  const counts = useDraftCounts();
  const now = useNow(60_000);

  if (state.isPending) return <Spinner label="Loading overview" />;
  if (state.isError) return <ErrorState error={state.error} onRetry={() => state.refetch()} />;

  const { connection, accountSummaries, contacts } = state.data;
  const autoReplied = accountSummaries.filter((s) => s.lastAutomatedReplyAt).length;

  return (
    <>
      <PageHeader title="Overview" description="How your DMs are being handled right now." />

      <div className={styles.stats}>
        <Link to="/inbox" className={`${styles.stat} ${styles.statLink}`}>
          <span className={styles.statLabel}>Needs review</span>
          <span className={styles.statValue}>{counts.data?.pending ?? "–"}</span>
          <span className={styles.statHint}>Open the inbox →</span>
        </Link>
        <Link to="/inbox?view=failed" className={`${styles.stat} ${styles.statLink}`}>
          <span className={styles.statLabel}>Failed sends</span>
          <span className={styles.statValue}>{counts.data?.failed ?? "–"}</span>
          <span className={styles.statHint}>Retry from the inbox →</span>
        </Link>
        <div className={styles.stat}>
          <span className={styles.statLabel}>People who messaged</span>
          <span className={styles.statValue}>{accountSummaries.length}</span>
          <span className={styles.statHint}>{autoReplied} got an automatic reply</span>
        </div>
        <Link to="/connection" className={`${styles.stat} ${styles.statLink}`}>
          <span className={styles.statLabel}>Instagram</span>
          <span className={styles.statBadge}>
            <ConnectionBadge status={connection.status} />
          </span>
          <span className={styles.statHint}>
            {connection.pageName ?? `${contacts.length} contacts saved`}
          </span>
        </Link>
      </div>

      <Card
        title="Recent conversations"
        description="Everyone who has messaged you, most recent first."
        flush={accountSummaries.length > 0}
      >
        {accountSummaries.length === 0 ? (
          <EmptyState
            icon="✉"
            title="No messages yet"
            description="When someone DMs your Instagram account, they'll appear here."
          />
        ) : (
          <table>
            <thead>
              <tr>
                <th>Account</th>
                <th>Last message</th>
                <th>Messages</th>
                <th>Last auto-reply</th>
              </tr>
            </thead>
            <tbody>
              {accountSummaries.map((summary) => (
                <tr key={summary.senderIgId}>
                  <td>
                    <div className={styles.account}>
                      <Avatar id={summary.senderIgId} size={28} />
                      <span className={styles.accountName}>{summary.senderIgId}</span>
                      <SegmentBadge segment={summary.segment} />
                    </div>
                  </td>
                  <td>
                    <div className={styles.lastMessage}>{summary.lastInboundText || "—"}</div>
                    <div className="muted" title={formatDateTime(summary.lastInboundAt)}>
                      {timeAgo(summary.lastInboundAt, now)}
                    </div>
                  </td>
                  <td>{summary.inboundCount}</td>
                  <td title={formatDateTime(summary.lastAutomatedReplyAt)}>
                    {summary.lastAutomatedReplyAt
                      ? timeAgo(summary.lastAutomatedReplyAt, now)
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
