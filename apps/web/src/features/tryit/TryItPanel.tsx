import { type FormEvent, useState } from "react";
import { usePreviewDraft } from "../../api/knowledge";
import { useTestRule } from "../../api/rules";
import type { ContactSegment, PreviewResponse, RuleView } from "../../api/types";
import { useToast } from "../../components/toast/ToastProvider";
import { Badge, Button, Card, Field } from "../../components/ui";
import { formatPercent } from "../../lib/format";
import {
  holdReasonText,
  intentLabel,
  SEGMENT_LABEL,
  SEGMENTS,
  SOURCE_LABEL
} from "../../lib/labels";
import styles from "./TryItPanel.module.css";

/**
 * Type a made-up customer message and see what InstaReply would do with it.
 *
 * - "full" runs the whole pipeline (template → rules → AI with your facts). AI drafts are real
 *   calls to your provider.
 * - "rules" only checks the keyword rules, which is free.
 *
 * Nothing is saved or sent in either mode.
 */
export function TryItPanel({
  mode = "full",
  onRuleMatched
}: {
  mode?: "full" | "rules";
  /** Called with the matching rule's ID (or null), so a list can highlight it. */
  onRuleMatched?: (ruleId: string | null) => void;
}) {
  const toast = useToast();
  const preview = usePreviewDraft();
  const testRule = useTestRule();
  const [text, setText] = useState("");
  const [segment, setSegment] = useState<ContactSegment>("STRANGER");
  const [result, setResult] = useState<
    | { kind: "preview"; preview: PreviewResponse; segment: ContactSegment }
    | { kind: "rule"; rule: RuleView | null }
    | null
  >(null);
  const busy = preview.isPending || testRule.isPending;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const input = { text: text.trim(), segment };
    if (!input.text) return;
    if (mode === "rules") {
      testRule.mutate(input, {
        onSuccess: ({ rule }) => {
          setResult({ kind: "rule", rule });
          onRuleMatched?.(rule?.id ?? null);
        },
        onError: toast.error
      });
    } else {
      preview.mutate(input, {
        onSuccess: (response) => {
          setResult({ kind: "preview", preview: response, segment });
          onRuleMatched?.(response.rule?.id ?? null);
        },
        onError: toast.error
      });
    }
  };

  return (
    <Card
      title="Try it"
      description={
        mode === "rules"
          ? "Check which rule would answer a message. Free, and nothing is saved."
          : "See the reply a customer would get. Nothing is saved or sent."
      }
    >
      <form className={styles.form} onSubmit={submit}>
        <Field label="Customer message">
          <textarea
            rows={3}
            value={text}
            maxLength={1000}
            placeholder="e.g. Do you ship to Canada?"
            onChange={(event) => setText(event.target.value)}
          />
        </Field>
        <div className={styles.row}>
          <Field label="As a">
            <select
              value={segment}
              onChange={(event) => setSegment(event.target.value as ContactSegment)}
            >
              {SEGMENTS.map((value) => (
                <option key={value} value={value}>
                  {SEGMENT_LABEL[value]}
                </option>
              ))}
            </select>
          </Field>
          <Button type="submit" variant="primary" loading={busy} disabled={!text.trim()}>
            {mode === "rules" ? "Check rules" : "Draft a reply"}
          </Button>
        </div>
        {mode === "full" && (
          <p className={styles.note}>If no rule matches, this makes a real (billed) AI call.</p>
        )}
      </form>

      {result?.kind === "rule" && (
        <div className={styles.result} aria-live="polite">
          {result.rule ? (
            <>
              <p>
                <strong>“{result.rule.name}”</strong> would answer:
              </p>
              <p className={styles.bubble}>{result.rule.replyTemplate}</p>
            </>
          ) : (
            <p className="muted">No rule matches, so the AI would draft this one.</p>
          )}
        </div>
      )}

      {result?.kind === "preview" && <PreviewResult {...result} />}
    </Card>
  );
}

function PreviewResult({
  preview,
  segment
}: {
  preview: PreviewResponse;
  segment: ContactSegment;
}) {
  const hold = holdReasonText({
    holdReason: preview.holdReason,
    confidence: preview.confidence,
    customer: { igId: "", segment },
    rule: preview.rule
  });
  return (
    <div className={styles.result} aria-live="polite">
      <p className={styles.bubble}>{preview.reply}</p>
      <div className={styles.chips}>
        <Badge>{preview.rule ? `Rule: ${preview.rule.name}` : SOURCE_LABEL[preview.source]}</Badge>
        <Badge>{intentLabel(preview.intent)}</Badge>
        <Badge>{formatPercent(preview.confidence)} sure</Badge>
      </div>
      {hold ? (
        <p className={styles.hold}>Would wait in the inbox: {hold}</p>
      ) : (
        <p className={styles.auto}>Would be sent automatically</p>
      )}
    </div>
  );
}
