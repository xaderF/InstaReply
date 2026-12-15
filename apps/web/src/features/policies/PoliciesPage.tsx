import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router";
import { useConsoleState, useSavePolicy } from "../../api/console";
import type { PolicyView } from "../../api/types";
import { SegmentBadge } from "../../components/domain/badges";
import { useToast } from "../../components/toast/ToastProvider";
import { Button, Card, ErrorState, Field, PageHeader, Spinner, Switch } from "../../components/ui";
import { SEGMENT_DESCRIPTION, SEGMENT_LABEL } from "../../lib/labels";
import { STORAGE_KEYS, storage } from "../../lib/storage";
import styles from "./PoliciesPage.module.css";

function PolicyCard({
  policy,
  contacts,
  highlighted
}: {
  policy: PolicyView;
  contacts: number;
  highlighted: boolean;
}) {
  const save = useSavePolicy();
  const toast = useToast();
  const [draft, setDraft] = useState(policy);
  const dirty =
    draft.autoSend !== policy.autoSend ||
    draft.requireHumanApproval !== policy.requireHumanApproval ||
    (draft.template ?? "") !== (policy.template ?? "");

  return (
    <div
      id={`policy-${policy.segment}`}
      className={styles.anchor}
      data-highlighted={highlighted || undefined}
    >
      <Card
        title={<SegmentBadge segment={policy.segment} />}
        description={SEGMENT_DESCRIPTION[policy.segment]}
        actions={
          <Link to={`/contacts?segment=${policy.segment}`} className={styles.count}>
            {contacts} contact{contacts === 1 ? "" : "s"} →
          </Link>
        }
      >
        <div className={styles.fields}>
          <Switch
            label="Send replies automatically"
            hint="Off: every reply waits in the inbox for you."
            checked={draft.autoSend}
            onChange={(autoSend) => setDraft({ ...draft, autoSend })}
          />
          <Switch
            label="Always ask me first"
            hint="Even when auto-send is on, hold every reply for approval."
            checked={draft.requireHumanApproval}
            onChange={(requireHumanApproval) => setDraft({ ...draft, requireHumanApproval })}
          />
          <Field
            label="Fixed reply (optional)"
            hint="If set, this exact text is used instead of a keyword rule or AI draft."
          >
            <textarea
              value={draft.template ?? ""}
              onChange={(event) => setDraft({ ...draft, template: event.target.value })}
              placeholder="Thanks for reaching out! We'll get back to you soon."
              rows={2}
            />
          </Field>
          <div className={styles.footer}>
            {dirty && <span className="muted">Unsaved changes</span>}
            {dirty && (
              <Button variant="ghost" onClick={() => setDraft(policy)} disabled={save.isPending}>
                Discard
              </Button>
            )}
            <Button
              variant="primary"
              disabled={!dirty}
              loading={save.isPending}
              onClick={() =>
                save.mutate(draft, {
                  onSuccess: () => toast.success(`${SEGMENT_LABEL[policy.segment]} policy saved.`),
                  onError: toast.error
                })
              }
            >
              Save
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

export function PoliciesPage() {
  const state = useConsoleState();
  const { hash } = useLocation();
  const target = hash.replace(/^#policy-/, "");

  // Opening this page completes the "Review reply policies" setup step.
  useEffect(() => {
    if (storage.get(STORAGE_KEYS.policiesReviewed) === null) {
      storage.set(STORAGE_KEYS.policiesReviewed, new Date().toISOString());
    }
  }, []);

  // Links like /policies#policy-VIP (from a held draft) scroll to that segment's card.
  const loaded = Boolean(state.data);
  useEffect(() => {
    if (!loaded || !hash) return;
    document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: "center" });
  }, [loaded, hash]);

  if (state.isPending) return <Spinner label="Loading policies" />;
  if (state.isError) return <ErrorState error={state.error} onRetry={() => state.refetch()} />;

  return (
    <>
      <PageHeader
        title="Reply policies"
        description="Decide, per segment, which replies go out on their own and which wait for you."
      />

      <ol className={styles.explainer}>
        <li>
          A message arrives and gets a draft: the segment's fixed reply, a keyword rule, or an AI
          draft (which sees the conversation so far).
        </li>
        <li>
          It's sent automatically only if the policy allows it, the draft is confident (60%+), and
          nothing needs a person, like a refund.
        </li>
        <li>Everything else waits in the inbox, where you can edit, send or reject it.</li>
      </ol>

      <div className={styles.grid}>
        {state.data.policies.map((policy) => (
          // Remount after a save so the form starts from the saved values.
          <PolicyCard
            key={JSON.stringify(policy)}
            policy={policy}
            contacts={state.data.stats.segmentCounts[policy.segment]}
            highlighted={target === policy.segment}
          />
        ))}
      </div>
    </>
  );
}
