import { useMemo, useState } from "react";
import { useDeleteKnowledgeEntry, useKnowledge, useSaveKnowledgeEntry } from "../../api/knowledge";
import type { KnowledgeEntryView } from "../../api/types";
import { useToast } from "../../components/toast/ToastProvider";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Meter,
  PageHeader,
  Spinner,
  Switch
} from "../../components/ui";
import { KNOWLEDGE_CATEGORIES, KNOWLEDGE_CATEGORY_LABEL } from "../../lib/labels";
import { TryItPanel } from "../tryit/TryItPanel";
import { BusinessProfileCard } from "./BusinessProfileCard";
import { EntryEditor, type EntryDraft } from "./EntryEditor";
import styles from "./KnowledgePage.module.css";

export function KnowledgePage() {
  const knowledge = useKnowledge();
  const save = useSaveKnowledgeEntry();
  const remove = useDeleteKnowledgeEntry();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<EntryDraft | null>(null);

  const groups = useMemo(() => {
    const query = search.trim().toLowerCase();
    const items = (knowledge.data?.items ?? []).filter(
      (item) =>
        !query ||
        item.title.toLowerCase().includes(query) ||
        item.content.toLowerCase().includes(query)
    );
    return KNOWLEDGE_CATEGORIES.map((category) => ({
      category,
      items: items.filter((item) => item.category === category)
    })).filter((group) => group.items.length > 0);
  }, [knowledge.data, search]);

  const toggle = (entry: KnowledgeEntryView, enabled: boolean) =>
    save.mutate(
      {
        id: entry.id,
        title: entry.title,
        content: entry.content,
        category: entry.category,
        enabled
      },
      { onError: toast.error }
    );

  const deleteEntry = (entry: KnowledgeEntryView) => {
    if (!window.confirm(`Delete “${entry.title}”?`)) return;
    remove.mutate(entry.id, {
      onSuccess: () => toast.show(`Deleted “${entry.title}”.`),
      onError: toast.error
    });
  };

  return (
    <>
      <PageHeader
        title="Knowledge"
        description="Facts the AI answers from: prices, shipping, hours, policies. If a question isn't covered here, the AI says a team member will follow up and holds the reply for you."
        actions={
          <Button variant="primary" onClick={() => setEditing({})}>
            Add a fact
          </Button>
        }
      />

      <div className={styles.layout}>
        <div className={styles.main}>
          {editing && (
            <EntryEditor
              key={editing.id ?? "new"}
              initial={editing}
              onDone={() => setEditing(null)}
            />
          )}

          {knowledge.isPending ? (
            <Spinner label="Loading knowledge" />
          ) : knowledge.isError ? (
            <ErrorState error={knowledge.error} onRetry={() => knowledge.refetch()} />
          ) : (
            <>
              <BudgetCard {...knowledge.data.budget} />

              {knowledge.data.items.length === 0 ? (
                <EmptyState
                  icon="✎"
                  title="No facts yet"
                  description="Start with what customers ask most: prices, shipping, returns and opening hours."
                  action={<Button onClick={() => setEditing({})}>Add your first fact</Button>}
                />
              ) : (
                <>
                  <input
                    type="search"
                    className={styles.search}
                    placeholder="Search facts"
                    aria-label="Search facts"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                  {groups.length === 0 && <p className="muted">No facts match “{search}”.</p>}
                  {groups.map((group) => (
                    <Card key={group.category} title={KNOWLEDGE_CATEGORY_LABEL[group.category]}>
                      <ul className={styles.entries}>
                        {group.items.map((entry) => (
                          <li
                            key={entry.id}
                            className={styles.entry}
                            data-off={!entry.enabled || undefined}
                          >
                            <div className={styles.entryText}>
                              <div className={styles.entryTitle}>
                                {entry.title}
                                {entry.enabled && !entry.inPrompt && (
                                  <Badge
                                    tone="info"
                                    title="Past the prompt budget: included only in replies to messages it's relevant to"
                                  >
                                    When relevant
                                  </Badge>
                                )}
                              </div>
                              <p className={styles.entryContent}>{entry.content}</p>
                            </div>
                            <div className={styles.entryActions}>
                              <Switch
                                label={<span className="sr-only">Use “{entry.title}”</span>}
                                checked={entry.enabled}
                                onChange={(enabled) => toggle(entry, enabled)}
                              />
                              <Button size="sm" variant="ghost" onClick={() => setEditing(entry)}>
                                Edit
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => deleteEntry(entry)}>
                                Delete
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </Card>
                  ))}
                </>
              )}
            </>
          )}
        </div>

        <aside className={styles.side}>
          <BusinessProfileCard />
          <TryItPanel />
        </aside>
      </div>
    </>
  );
}

function BudgetCard({
  usedChars,
  budgetChars,
  omitted
}: {
  usedChars: number;
  budgetChars: number;
  omitted: number;
}) {
  return (
    <div className={styles.budget}>
      <div className={styles.budgetText}>
        <span>Prompt budget</span>
        <span className="muted">
          {usedChars.toLocaleString()} / {budgetChars.toLocaleString()} characters
        </span>
      </div>
      <Meter value={usedChars} max={budgetChars} label="Prompt budget used" />
      {omitted > 0 && (
        <p className={styles.budgetWarning}>
          {omitted} enabled {omitted === 1 ? "fact doesn't" : "facts don't"} fit in every reply. For
          each message, search picks the most relevant facts first, so they're still used when a
          customer asks about them.
        </p>
      )}
    </div>
  );
}
