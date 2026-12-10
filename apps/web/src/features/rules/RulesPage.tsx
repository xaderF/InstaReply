import { useState } from "react";
import { useDeleteRule, useReorderRules, useRules, useSaveRule } from "../../api/rules";
import type { RuleView } from "../../api/types";
import { SegmentBadge } from "../../components/domain/badges";
import { useToast } from "../../components/toast/ToastProvider";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  Spinner,
  Switch
} from "../../components/ui";
import { timeAgo } from "../../lib/format";
import { asRuleIntent, intentLabel } from "../../lib/labels";
import { useNow } from "../../lib/useNow";
import { TryItPanel } from "../tryit/TryItPanel";
import { RuleEditor } from "./RuleEditor";
import styles from "./RulesPage.module.css";

export function RulesPage() {
  const rules = useRules();
  const save = useSaveRule();
  const remove = useDeleteRule();
  const reorder = useReorderRules();
  const toast = useToast();
  const now = useNow(60_000);
  const [editing, setEditing] = useState<Partial<RuleView> | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);

  const items = rules.data?.items ?? [];

  const move = (index: number, direction: -1 | 1) => {
    const ids = items.map((rule) => rule.id);
    const target = index + direction;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    reorder.mutate(ids, { onError: toast.error });
  };

  const toggle = (rule: RuleView, enabled: boolean) => {
    const { id, name, keywords, matchMode, replyTemplate, confidence, segments, requireApproval } =
      rule;
    save.mutate(
      {
        ...{ id, name, keywords, matchMode, replyTemplate, confidence, segments, requireApproval },
        intent: asRuleIntent(rule.intent),
        enabled
      },
      { onError: toast.error }
    );
  };

  const deleteRule = (rule: RuleView) => {
    if (!window.confirm(`Delete the “${rule.name}” rule?`)) return;
    remove.mutate(rule.id, {
      onSuccess: () => toast.show(`Deleted “${rule.name}”.`),
      onError: toast.error
    });
  };

  return (
    <>
      <PageHeader
        title="Keyword rules"
        description="Instant, fixed replies for common questions. Rules are checked top to bottom; the first match answers, and the AI is only used when none match."
        actions={
          <Button variant="primary" onClick={() => setEditing({})}>
            Add a rule
          </Button>
        }
      />

      <div className={styles.layout}>
        <div className={styles.main}>
          {editing && (
            <RuleEditor
              key={editing.id ?? "new"}
              initial={editing}
              onDone={() => setEditing(null)}
            />
          )}

          {rules.isPending ? (
            <Spinner label="Loading rules" />
          ) : rules.isError ? (
            <ErrorState error={rules.error} onRetry={() => rules.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState
              icon="⚡"
              title="No rules"
              description="Every message will go to the AI. Add a rule for questions you always answer the same way."
              action={<Button onClick={() => setEditing({})}>Add a rule</Button>}
            />
          ) : (
            <ol className={styles.list}>
              {items.map((rule, index) => (
                <li
                  key={rule.id}
                  className={styles.rule}
                  data-off={!rule.enabled || undefined}
                  data-highlighted={rule.id === highlighted || undefined}
                  aria-label={`Rule ${index + 1}: ${rule.name}`}
                >
                  <div className={styles.order}>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Move ${rule.name} up`}
                      disabled={index === 0 || reorder.isPending}
                      onClick={() => move(index, -1)}
                    >
                      ↑
                    </Button>
                    <span className={styles.position}>{index + 1}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Move ${rule.name} down`}
                      disabled={index === items.length - 1 || reorder.isPending}
                      onClick={() => move(index, 1)}
                    >
                      ↓
                    </Button>
                  </div>

                  <div className={styles.body}>
                    <div className={styles.titleRow}>
                      <span className={styles.name}>{rule.name}</span>
                      <Badge>{intentLabel(rule.intent)}</Badge>
                      {rule.requireApproval && <Badge tone="warning">Asks you first</Badge>}
                      {rule.segments.map((segment) => (
                        <SegmentBadge key={segment} segment={segment} />
                      ))}
                    </div>
                    <div className={styles.keywords}>
                      <span className="muted">
                        {rule.matchMode === "ALL" ? "All of" : "Any of"}
                      </span>
                      {rule.keywords.map((keyword) => (
                        <code key={keyword} className={styles.keyword}>
                          {keyword}
                        </code>
                      ))}
                    </div>
                    <p className={styles.reply}>{rule.replyTemplate}</p>
                    <p className={styles.stats}>
                      {rule.timesMatched > 0
                        ? `Matched ${rule.timesMatched}× · last ${timeAgo(rule.lastMatchedAt, now)}`
                        : "Not matched yet"}
                    </p>
                  </div>

                  <div className={styles.actions}>
                    <Switch
                      label={<span className="sr-only">Use the {rule.name} rule</span>}
                      checked={rule.enabled}
                      onChange={(enabled) => toggle(rule, enabled)}
                    />
                    <Button size="sm" variant="ghost" onClick={() => setEditing(rule)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => deleteRule(rule)}>
                      Delete
                    </Button>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>

        <aside className={styles.side}>
          <TryItPanel mode="rules" onRuleMatched={setHighlighted} />
        </aside>
      </div>
    </>
  );
}
