import { type FormEvent, useState } from "react";
import { useSaveKnowledgeEntry } from "../../api/knowledge";
import type { KnowledgeCategory, KnowledgeEntryView } from "../../api/types";
import { useToast } from "../../components/toast/ToastProvider";
import { Button, Card, Field, Switch } from "../../components/ui";
import { KNOWLEDGE_CATEGORIES, KNOWLEDGE_CATEGORY_LABEL } from "../../lib/labels";
import styles from "./KnowledgePage.module.css";

export type EntryDraft = Partial<KnowledgeEntryView>;

const MAX_CONTENT = 2000;

export function EntryEditor({ initial, onDone }: { initial: EntryDraft; onDone: () => void }) {
  const save = useSaveKnowledgeEntry();
  const toast = useToast();
  const [title, setTitle] = useState(initial.title ?? "");
  const [content, setContent] = useState(initial.content ?? "");
  const [category, setCategory] = useState<KnowledgeCategory>(initial.category ?? "FAQ");
  const [enabled, setEnabled] = useState(initial.enabled ?? true);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(
      { id: initial.id, title, content, category, enabled },
      {
        onSuccess: () => {
          toast.success(initial.id ? "Fact updated." : "Fact added.");
          onDone();
        },
        onError: toast.error
      }
    );
  };

  return (
    <Card title={initial.id ? "Edit fact" : "New fact"}>
      <form className={styles.editor} onSubmit={submit}>
        <div className={styles.editorRow}>
          <Field label="Title" hint="What the fact is about, e.g. “Shipping to Canada”.">
            <input
              required
              maxLength={120}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
          <Field label="Category">
            <select
              value={category}
              onChange={(event) => setCategory(event.target.value as KnowledgeCategory)}
            >
              {KNOWLEDGE_CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {KNOWLEDGE_CATEGORY_LABEL[value]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field
          label="The fact"
          hint={`Write it the way you'd tell a new employee. ${content.length}/${MAX_CONTENT}`}
        >
          <textarea
            required
            rows={3}
            maxLength={MAX_CONTENT}
            value={content}
            placeholder="Yes, we ship to Canada. Flat $8, arrives in 5–7 business days."
            onChange={(event) => setContent(event.target.value)}
          />
        </Field>
        <Switch label="Use this fact" checked={enabled} onChange={setEnabled} />
        <div className={styles.editorActions}>
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={save.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Card>
  );
}
