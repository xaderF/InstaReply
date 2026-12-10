import { useThreadMessages } from "../../api/drafts";
import { ErrorState, Spinner } from "../../components/ui";
import { formatDateTime, timeAgo } from "../../lib/format";
import styles from "./ConversationThread.module.css";

/** The conversation around a draft: the same history the AI saw when drafting. */
export function ConversationThread({ threadId, now }: { threadId: string; now: number }) {
  const thread = useThreadMessages(threadId, true);

  if (thread.isPending) {
    return (
      <div className={styles.loading}>
        <Spinner label="Loading conversation" />
      </div>
    );
  }
  if (thread.isError) return <ErrorState error={thread.error} onRetry={() => thread.refetch()} />;

  return (
    <ol className={styles.thread} aria-label="Conversation">
      {thread.data.items.map((message) => {
        const fromBusiness = message.direction === "OUT";
        return (
          <li key={message.id} className={fromBusiness ? styles.out : styles.in}>
            <span className={styles.bubble}>{message.text || <em>(no text)</em>}</span>
            <span className={styles.time} title={formatDateTime(message.receivedAt)}>
              {fromBusiness ? "You" : "Customer"} · {timeAgo(message.receivedAt, now)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
