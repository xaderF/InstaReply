import { type FormEvent, type KeyboardEvent, useState } from "react";
import { Link } from "react-router";
import { useSetContactSegment } from "../../api/console";
import { useConversation, useReplyInThread } from "../../api/conversations";
import { useDrafts } from "../../api/drafts";
import { Avatar } from "../../components/domain/Avatar";
import { SegmentSelect } from "../../components/domain/SegmentSelect";
import { useToast } from "../../components/toast/ToastProvider";
import { Badge, Button, ErrorState, Spinner } from "../../components/ui";
import { countdown, MAX_REPLY_LENGTH, replyWindowExpiresAt } from "../../lib/format";
import { ACTIONABLE_STATUSES, SEGMENT_LABEL } from "../../lib/labels";
import { displayName } from "../../lib/people";
import { ConversationThread } from "../inbox/ConversationThread";
import { DraftCard } from "../inbox/DraftCard";
import styles from "./ConversationsPage.module.css";

export function ConversationPane({ threadId, now }: { threadId: string; now: number }) {
  const conversation = useConversation(threadId);
  const drafts = useDrafts(undefined, threadId);
  const setSegment = useSetContactSegment();
  const reply = useReplyInThread(threadId);
  const toast = useToast();
  const [text, setText] = useState("");

  if (conversation.isPending) {
    return (
      <div className={styles.center}>
        <Spinner label="Loading conversation" />
      </div>
    );
  }
  if (conversation.isError) {
    return <ErrorState error={conversation.error} onRetry={() => conversation.refetch()} />;
  }

  const { customer, lastInboundAt } = conversation.data;
  const name = displayName(customer.senderIgId, customer.username);
  const waiting = (drafts.data?.pages.flatMap((page) => page.items) ?? []).filter((draft) =>
    ACTIONABLE_STATUSES.includes(draft.status)
  );
  const replyWindow = countdown(replyWindowExpiresAt(lastInboundAt), now);
  const tooLong = text.length > MAX_REPLY_LENGTH;
  const canSend = Boolean(text.trim()) && !tooLong && !replyWindow.expired && !reply.isPending;

  const send = (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSend) return;
    reply.mutate(text.trim(), {
      onSuccess: () => {
        toast.success(`Reply sent to ${name}.`);
        setText("");
      },
      onError: toast.error
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) send(event);
  };

  return (
    <div className={styles.conversation}>
      <header className={styles.paneHeader}>
        <Avatar id={customer.senderIgId} src={customer.profilePicUrl} name={name} size={40} />
        <div className={styles.paneWho}>
          <span className={styles.paneName}>{name}</span>
          <span className="muted">
            {customer.name ? `${customer.name} · ` : ""}
            {conversation.data.inboundCount} message
            {conversation.data.inboundCount === 1 ? "" : "s"} from them
          </span>
        </div>
        <div className={styles.paneSegment}>
          <SegmentSelect
            label={`Segment for ${name}`}
            value={customer.segment}
            disabled={setSegment.isPending}
            onChange={(segment) =>
              setSegment.mutate(
                { senderIgId: customer.senderIgId, segment },
                {
                  onSuccess: () => toast.success(`${name} is now ${SEGMENT_LABEL[segment]}.`),
                  onError: toast.error
                }
              )
            }
          />
          <Link to={`/policies#policy-${customer.segment}`} className={styles.small}>
            {SEGMENT_LABEL[customer.segment]} policy →
          </Link>
        </div>
      </header>

      <div className={styles.messages}>
        <ConversationThread threadId={threadId} now={now} fill />
      </div>

      {waiting.map((draft) => (
        <div key={`${draft.id}:${draft.text}`} className={styles.draft}>
          <DraftCard draft={draft} now={now} inConversation />
        </div>
      ))}

      <form className={styles.composer} onSubmit={send}>
        <label htmlFor="conversation-reply" className={styles.composerLabel}>
          {waiting.length > 0 ? "Or write your own reply" : "Reply"}
          <Badge tone={replyWindow.expired ? "neutral" : replyWindow.urgent ? "warning" : "info"}>
            {replyWindow.label}
          </Badge>
        </label>
        <textarea
          id="conversation-reply"
          rows={2}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          disabled={replyWindow.expired || reply.isPending}
          placeholder={
            replyWindow.expired
              ? "Instagram only allows replies within 24 hours of their last message."
              : `Message ${name}…`
          }
        />
        <div className={styles.composerFooter}>
          <span className={styles.small} data-over={tooLong || undefined}>
            {waiting.length > 0 && "Sending this replaces the drafted reply. "}
            {text.length}/{MAX_REPLY_LENGTH}
          </span>
          <Button
            type="submit"
            variant="primary"
            loading={reply.isPending}
            disabled={!canSend}
            title="Send (⌘/Ctrl + Enter)"
          >
            Send
          </Button>
        </div>
      </form>
    </div>
  );
}
