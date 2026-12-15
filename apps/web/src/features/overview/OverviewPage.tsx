import { Link } from "react-router";
import { useConsoleState } from "../../api/console";
import { useConversations } from "../../api/conversations";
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
  const conversations = useConversations("", 10);
  const now = useNow(60_000);

  if (state.isPending) return <Spinner label="Loading overview" />;
  if (state.isError) return <ErrorState error={state.error} onRetry={() => state.refetch()} />;

  const { connection, stats } = state.data;
  const recent = conversations.data?.pages[0]?.items ?? [];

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
          <span className={styles.statValue}>{stats.customers}</span>
          <span className={styles.statHint}>{stats.messages} messages in total</span>
        </div>
        <Link to="/connection" className={`${styles.stat} ${styles.statLink}`}>
          <span className={styles.statLabel}>Instagram</span>
          <span className={styles.statBadge}>
            <ConnectionBadge status={connection.status} />
          </span>
          <span className={styles.statHint}>
            {connection.pageName ?? "Open connection settings"}
          </span>
        </Link>
      </div>

      <Card
        title="Recent conversations"
        description="The 10 most recent conversations."
        flush={recent.length > 0}
      >
        {conversations.isPending ? (
          <Spinner label="Loading conversations" />
        ) : conversations.isError ? (
          <ErrorState error={conversations.error} onRetry={() => conversations.refetch()} />
        ) : recent.length === 0 ? (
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
              {recent.map((summary) => (
                <tr key={summary.threadId}>
                  <td>
                    <div className={styles.account}>
                      <Avatar id={summary.customer.senderIgId} size={28} />
                      <span className={styles.accountName}>{summary.customer.senderIgId}</span>
                      <SegmentBadge segment={summary.customer.segment} />
                    </div>
                  </td>
                  <td>
                    <div className={styles.lastMessage}>{summary.lastMessage.text || "—"}</div>
                    <div className="muted" title={formatDateTime(summary.lastMessage.at)}>
                      {timeAgo(summary.lastMessage.at, now)}
                    </div>
                  </td>
                  <td>{summary.inboundCount}</td>
                  <td title={formatDateTime(summary.lastAutoReplyAt)}>
                    {summary.lastAutoReplyAt ? timeAgo(summary.lastAutoReplyAt, now) : "—"}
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
