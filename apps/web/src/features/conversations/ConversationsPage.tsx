import { useState } from "react";
import { Link, NavLink, useParams } from "react-router";
import { useConversations } from "../../api/conversations";
import { Avatar } from "../../components/domain/Avatar";
import { SegmentBadge } from "../../components/domain/badges";
import { Button, EmptyState, ErrorState, PageHeader, Spinner } from "../../components/ui";
import { formatDateTime, timeAgo } from "../../lib/format";
import { displayName } from "../../lib/people";
import { useDebounced } from "../../lib/useDebounced";
import { useNow } from "../../lib/useNow";
import { ConversationPane } from "./ConversationPane";
import styles from "./ConversationsPage.module.css";

/**
 * Every conversation on the left, the selected one on the right: its messages, any draft
 * waiting for review, and a box to reply. On narrow screens only one side shows at a time.
 */
export function ConversationsPage() {
  const { threadId } = useParams();
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search.trim());
  const conversations = useConversations(debouncedSearch);
  const now = useNow(30_000);
  const items = conversations.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <>
      <PageHeader
        title="Conversations"
        description="Everyone who has messaged you. Open one to read the whole thread and reply yourself."
      />

      <div className={styles.layout} data-selected={threadId ? "" : undefined}>
        <section className={styles.list} aria-label="Conversations">
          <input
            className={styles.search}
            type="search"
            placeholder="Search by name, @username or ID"
            aria-label="Search conversations"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />

          {conversations.isPending ? (
            <div className={styles.center}>
              <Spinner label="Loading conversations" />
            </div>
          ) : conversations.isError ? (
            <ErrorState error={conversations.error} onRetry={() => conversations.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState
              icon="✉"
              title={debouncedSearch ? "No matches" : "No conversations yet"}
              description={
                debouncedSearch
                  ? "Try a different name or ID."
                  : "When someone DMs your Instagram account, the conversation shows up here."
              }
            />
          ) : (
            <ul className={styles.items}>
              {items.map((conversation) => {
                const { customer, lastMessage } = conversation;
                const name = displayName(customer.senderIgId, customer.username);
                return (
                  <li key={conversation.threadId}>
                    <NavLink
                      to={`/conversations/${conversation.threadId}`}
                      className={({ isActive }) =>
                        `${styles.item} ${isActive ? styles.itemActive : ""}`
                      }
                    >
                      <Avatar
                        id={customer.senderIgId}
                        src={customer.profilePicUrl}
                        name={name}
                        size={36}
                      />
                      <span className={styles.itemBody}>
                        <span className={styles.itemTop}>
                          <span className={styles.itemName}>{name}</span>
                          <span className={styles.itemTime} title={formatDateTime(lastMessage.at)}>
                            {timeAgo(lastMessage.at, now)}
                          </span>
                        </span>
                        <span className={styles.itemPreview}>
                          {lastMessage.direction === "OUT" && "You: "}
                          {lastMessage.text || "(no text)"}
                        </span>
                        <span className={styles.itemBadges}>
                          <SegmentBadge segment={customer.segment} />
                          {conversation.needsReview > 0 && (
                            <span className={styles.review}>Needs review</span>
                          )}
                        </span>
                      </span>
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          )}

          {conversations.hasNextPage && (
            <div className={styles.center}>
              <Button
                size="sm"
                onClick={() => conversations.fetchNextPage()}
                loading={conversations.isFetchingNextPage}
              >
                Load more
              </Button>
            </div>
          )}
        </section>

        <section className={styles.pane} aria-label="Selected conversation">
          {threadId ? (
            <>
              <Link to="/conversations" className={styles.back}>
                ← All conversations
              </Link>
              <ConversationPane key={threadId} threadId={threadId} now={now} />
            </>
          ) : (
            <EmptyState
              icon="☷"
              title="Pick a conversation"
              description="Its messages, any draft waiting for review and a reply box open here."
            />
          )}
        </section>
      </div>
    </>
  );
}
