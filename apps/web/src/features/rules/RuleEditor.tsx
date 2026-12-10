import { type FormEvent, useState } from "react";
import { useSaveRule } from "../../api/rules";
import type { ContactSegment, RuleMatchMode, RuleView } from "../../api/types";
import { useToast } from "../../components/toast/ToastProvider";
import { Button, Card, ChipInput, Field, SegmentedControl, Switch } from "../../components/ui";
import { MAX_REPLY_LENGTH } from "../../lib/format";
import {
  asRuleIntent,
  intentLabel,
  RULE_INTENTS,
  type RuleIntent,
  SEGMENT_LABEL,
  SEGMENTS
} from "../../lib/labels";
import styles from "./RulesPage.module.css";

export function RuleEditor({
  initial,
  onDone
}: {
  initial: Partial<RuleView>;
  onDone: () => void;
}) {
  const save = useSaveRule();
  const toast = useToast();
  const [name, setName] = useState(initial.name ?? "");
  const [keywords, setKeywords] = useState<string[]>(initial.keywords ?? []);
  const [matchMode, setMatchMode] = useState<RuleMatchMode>(initial.matchMode ?? "ANY");
  const [intent, setIntent] = useState<RuleIntent>(asRuleIntent(initial.intent));
  const [replyTemplate, setReplyTemplate] = useState(initial.replyTemplate ?? "");
  const [segments, setSegments] = useState<ContactSegment[]>(initial.segments ?? []);
  const [requireApproval, setRequireApproval] = useState(initial.requireApproval ?? false);
  const [confidence, setConfidence] = useState(Math.round((initial.confidence ?? 0.9) * 100));

  const toggleSegment = (segment: ContactSegment, on: boolean) =>
    setSegments(on ? [...segments, segment] : segments.filter((s) => s !== segment));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (keywords.length === 0) {
      toast.error(new Error("Add at least one keyword."));
      return;
    }
    save.mutate(
      {
        id: initial.id,
        name,
        keywords,
        matchMode,
        intent,
        replyTemplate,
        confidence: confidence / 100,
        segments,
        requireApproval,
        enabled: initial.enabled ?? true
      },
      {
        onSuccess: () => {
          toast.success(initial.id ? "Rule updated." : "Rule added at the bottom of the list.");
          onDone();
        },
        onError: toast.error
      }
    );
  };

  return (
    <Card title={initial.id ? `Edit “${initial.name}”` : "New rule"}>
      <form className={styles.editor} onSubmit={submit}>
        <div className={styles.editorRow}>
          <Field label="Name">
            <input
              required
              maxLength={80}
              value={name}
              placeholder="Gift wrapping"
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field label="Topic">
            <select
              value={intent}
              onChange={(event) => setIntent(asRuleIntent(event.target.value))}
            >
              {RULE_INTENTS.map((value) => (
                <option key={value} value={value}>
                  {intentLabel(value)}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field
          label="Keywords"
          hint="Whole words, any capitalization; plurals and -ed/-ing also match (“ship” matches “shipping”)."
        >
          <ChipInput label="Keywords" values={keywords} onChange={setKeywords} />
        </Field>

        <div className={styles.inline}>
          <span className={styles.inlineLabel}>Match when the message has</span>
          <SegmentedControl<RuleMatchMode>
            label="Match mode"
            value={matchMode}
            onChange={setMatchMode}
            options={[
              { value: "ANY", label: "any keyword" },
              { value: "ALL", label: "all keywords" }
            ]}
          />
        </div>

        <Field label="Reply" hint={`${replyTemplate.length}/${MAX_REPLY_LENGTH}`}>
          <textarea
            required
            rows={3}
            maxLength={MAX_REPLY_LENGTH}
            value={replyTemplate}
            onChange={(event) => setReplyTemplate(event.target.value)}
          />
        </Field>

        <fieldset className={styles.segments}>
          <legend>Only for (leave all unticked for everyone)</legend>
          {SEGMENTS.map((segment) => (
            <label key={segment} className={styles.checkbox}>
              <input
                type="checkbox"
                checked={segments.includes(segment)}
                onChange={(event) => toggleSegment(segment, event.target.checked)}
              />
              {SEGMENT_LABEL[segment]}
            </label>
          ))}
        </fieldset>

        <Field
          label={`Confidence: ${confidence}%`}
          hint="Below 60%, the reply always waits for you, even when auto-send is on."
        >
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={confidence}
            onChange={(event) => setConfidence(Number(event.target.value))}
          />
        </Field>

        <Switch
          label="Always ask me first"
          hint="Hold replies from this rule in the inbox, whatever the policy says."
          checked={requireApproval}
          onChange={setRequireApproval}
        />

        <div className={styles.editorActions}>
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={save.isPending}>
            Save rule
          </Button>
        </div>
      </form>
    </Card>
  );
}
