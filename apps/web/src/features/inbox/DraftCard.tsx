import { useId, useState } from "react";
import { useApproveDraft, useRegenerateDraft, useRejectDraft } from "../../api/drafts";
import type { DraftView } from "../../api/types";
import { Avatar } from "../../components/domain/Avatar";
import { DraftStatusBadge, SegmentBadge } from "../../components/domain/badges";
import { useToast } from "../../components/toast/ToastProvider";
import { Badge, Button } from "../../components/ui";
import {
  countdown,
  formatDateTime,
  formatPercent,
  MAX_REPLY_LENGTH,
  timeAgo
} from "../../lib/format";
import { ACTIONABLE_STATUSES, holdReasonText, intentLabel, SOURCE_LABEL } from "../../lib/labels";
import { ConversationThread } from "./ConversationThread";
import styles from "./DraftCard.module.css";

/**
 * One drafted reply. Pending and failed drafts can be edited and sent, regenerated or rejected;
 * everything else is shown read-only as history.
 *
 * Give it `key={draft.id + draft.text}` so a regenerated draft starts with fresh text.
 */
export function DraftCard({ draft, now }: { draft: DraftView; now: number }) {
  const toast = useToast();
  const approve = useApproveDraft();
  const reject = useRejectDraft();
  const regenerate = useRegenerateDraft();
  const [text, setText] = useState(draft.finalText ?? draft.text);
  const [showThread, setShowThread] = useState(false);
  const textareaId = useId();

  const actionable = ACTIONABLE_STATUSES.includes(draft.status);
  const replyWindow = countdown(draft.expiresAt, now);
  const edited = text.trim() !== draft.text;
  const tooLong = text.length > MAX_REPLY_LENGTH;
  const busy = approve.isPending || reject.isPending || regenerate.isPending;
  const holdReason = holdReasonText(draft);

  const send = () =>
    approve.mutate(
      { draft, text: edited ? text.trim() : undefined },
      {
        onSuccess: (result) =>
          result === "already-handled"
            ? toast.show("Someone already handled this draft.")
            : toast.success(`Reply sent to ${draft.customer.igId}.`),
        onError: toast.error
      }
    );

  const rejectDraft = () =>
    reject.mutate(
      { draft },
      {
        onSuccess: (result) =>
          toast.show(
            result === "already-handled" ? "Someone already handled this draft." : "Draft rejected."
          ),
        onError: toast.error
      }
    );

  const regenerateDraft = () => {
    if (edited && !window.confirm("Replace your edits with a new draft?")) return;
    regenerate.mutate(draft, {
      onSuccess: () => toast.success("New draft ready."),
      onError: toast.error
    });
  };

  return (
    <article className={styles.card} aria-label={`Draft for ${draft.customer.igId}`}>
      <header className={styles.header}>
        <Avatar id={draft.customer.igId} />
        <div className={styles.who}>
          <div className={styles.nameRow}>
            <span className={styles.name}>{draft.customer.igId}</span>
            <SegmentBadge segment={draft.customer.segment} />
          </div>
          <span className={styles.meta} title={formatDateTime(draft.message.receivedAt)}>
            {timeAgo(draft.message.receivedAt, now)}
          </span>
        </div>
        {actionable ? (
          <Badge tone={replyWindow.expired ? "neutral" : replyWindow.urgent ? "warning" : "info"}>
            {replyWindow.label}
          </Badge>
        ) : (
          <DraftStatusBadge status={draft.status} />
        )}
      </header>

      <p className={styles.message}>{draft.message.text || <em>(no text)</em>}</p>

      {actionable && (holdReason || draft.status === "FAILED") && (
        <p className={draft.status === "FAILED" ? styles.failed : styles.hold}>
          {draft.status === "FAILED"
            ? "The last send didn't go through. Check the reply and try again."
            : `Held: ${holdReason}`}
        </p>
      )}

      <div className={styles.reply}>
        <div className={styles.replyHeader}>
          <label htmlFor={textareaId} className={styles.replyLabel}>
            {actionable ? "Reply" : "Reply sent"}
          </label>
          <div className={styles.chips}>
            <Badge>{draft.rule ? `Rule: ${draft.rule.name}` : SOURCE_LABEL[draft.source]}</Badge>
            <Badge>{intentLabel(draft.intent)}</Badge>
            <Badge title="How sure the system was about this draft">
              {formatPercent(draft.confidence)} sure
            </Badge>
          </div>
        </div>

        {actionable ? (
          <>
            <textarea
              id={textareaId}
              value={text}
              onChange={(event) => setText(event.target.value)}
              disabled={busy}
              rows={3}
            />
            <div className={styles.counter} data-over={tooLong || undefined}>
              {edited && <span>Edited · </span>}
              {text.length}/{MAX_REPLY_LENGTH}
            </div>
          </>
        ) : (
          <p id={textareaId} className={styles.sent}>
            {draft.finalText ?? draft.text}
          </p>
        )}

        {!actionable && (
          <p className={styles.meta}>
            {draft.decidedAt ? formatDateTime(draft.decidedAt) : null}
            {draft.rejectReason ? ` · ${draft.rejectReason}` : null}
          </p>
        )}
      </div>

      <footer className={styles.footer}>
        {actionable && (
          <div className={styles.actions}>
            <Button
              variant="primary"
              onClick={send}
              loading={approve.isPending}
              disabled={busy || replyWindow.expired || !text.trim() || tooLong}
            >
              {draft.status === "FAILED" ? "Retry send" : edited ? "Send edited reply" : "Send"}
            </Button>
            <Button onClick={regenerateDraft} loading={regenerate.isPending} disabled={busy}>
              Regenerate
            </Button>
            <Button
              variant="danger"
              onClick={rejectDraft}
              loading={reject.isPending}
              disabled={busy}
            >
              Reject
            </Button>
          </div>
        )}
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={showThread}
          onClick={() => setShowThread((open) => !open)}
        >
          {showThread ? "Hide conversation" : "Show conversation"}
        </Button>
      </footer>

      {showThread && <ConversationThread threadId={draft.threadId} now={now} />}
    </article>
  );
}
