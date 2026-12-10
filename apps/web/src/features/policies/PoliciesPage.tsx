import { useState } from "react";
import { useConsoleState, useSavePolicy } from "../../api/console";
import type { PolicyView } from "../../api/types";
import { SegmentBadge } from "../../components/domain/badges";
import { useToast } from "../../components/toast/ToastProvider";
import { Button, Card, ErrorState, Field, PageHeader, Spinner, Switch } from "../../components/ui";
import { SEGMENT_DESCRIPTION, SEGMENT_LABEL } from "../../lib/labels";
import styles from "./PoliciesPage.module.css";

function PolicyCard({ policy }: { policy: PolicyView }) {
  const save = useSavePolicy();
  const toast = useToast();
  const [draft, setDraft] = useState(policy);
  const dirty =
    draft.autoSend !== policy.autoSend ||
    draft.requireHumanApproval !== policy.requireHumanApproval ||
    (draft.template ?? "") !== (policy.template ?? "");

  return (
    <Card
      title={<SegmentBadge segment={policy.segment} />}
      description={SEGMENT_DESCRIPTION[policy.segment]}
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
  );
}

export function PoliciesPage() {
  const state = useConsoleState();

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
          <PolicyCard key={JSON.stringify(policy)} policy={policy} />
        ))}
      </div>
    </>
  );
}
