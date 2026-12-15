import { useEffect, useRef } from "react";
import { useThreadMessages } from "../../api/drafts";
import { ErrorState, Spinner } from "../../components/ui";
import { formatDateTime, timeAgo } from "../../lib/format";
import styles from "./ConversationThread.module.css";

/**
 * A conversation's messages, oldest first: the same history the AI saw when drafting.
 * `fill` makes it take the available height (the Conversations page) instead of a short box.
 */
export function ConversationThread({
  threadId,
  now,
  fill = false
}: {
  threadId: string;
  now: number;
  fill?: boolean;
}) {
  const thread = useThreadMessages(threadId, true);
  const listRef = useRef<HTMLOListElement>(null);
  const lastId = thread.data?.items.at(-1)?.id;

  // Keep the newest message in view, like a chat app.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [lastId]);

  if (thread.isPending) {
    return (
      <div className={styles.loading}>
        <Spinner label="Loading conversation" />
      </div>
    );
  }
  if (thread.isError) return <ErrorState error={thread.error} onRetry={() => thread.refetch()} />;

  return (
    <ol
      ref={listRef}
      className={`${styles.thread} ${fill ? styles.fill : ""}`}
      aria-label="Conversation"
    >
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
