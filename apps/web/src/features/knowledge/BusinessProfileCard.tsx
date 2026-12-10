import { type FormEvent, useState } from "react";
import { useBusinessProfile, useSaveBusinessProfile } from "../../api/knowledge";
import type { BusinessProfileView } from "../../api/types";
import { useToast } from "../../components/toast/ToastProvider";
import { Button, Card, ErrorState, Field, Spinner } from "../../components/ui";
import styles from "./KnowledgePage.module.css";

export function BusinessProfileCard() {
  const profile = useBusinessProfile();

  return (
    <Card title="Business profile" description="Who you are and how you sound.">
      {profile.isPending ? (
        <Spinner label="Loading profile" />
      ) : profile.isError ? (
        <ErrorState error={profile.error} onRetry={() => profile.refetch()} />
      ) : (
        // Remount when the saved profile changes, so the form starts from it.
        <ProfileForm key={JSON.stringify(profile.data)} saved={profile.data} />
      )}
    </Card>
  );
}

function ProfileForm({ saved }: { saved: BusinessProfileView }) {
  const save = useSaveBusinessProfile();
  const toast = useToast();
  const [form, setForm] = useState({
    name: saved.name,
    description: saved.description ?? "",
    tone: saved.tone ?? "",
    signOff: saved.signOff ?? ""
  });
  const set = (field: keyof typeof form) => (value: string) => setForm({ ...form, [field]: value });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(form, {
      onSuccess: () => toast.success("Profile saved."),
      onError: toast.error
    });
  };

  return (
    <form className={styles.editor} onSubmit={submit}>
      <Field label="Business name">
        <input value={form.name} maxLength={120} onChange={(e) => set("name")(e.target.value)} />
      </Field>
      <Field label="What you do">
        <textarea
          rows={2}
          maxLength={1000}
          value={form.description}
          placeholder="Handmade leather bags, made to order in Montreal."
          onChange={(e) => set("description")(e.target.value)}
        />
      </Field>
      <Field label="Tone of voice">
        <input
          maxLength={300}
          value={form.tone}
          placeholder="Warm and casual, emojis sparingly"
          onChange={(e) => set("tone")(e.target.value)}
        />
      </Field>
      <Field label="Sign-off">
        <input
          maxLength={120}
          value={form.signOff}
          placeholder="— Maya"
          onChange={(e) => set("signOff")(e.target.value)}
        />
      </Field>
      <div className={styles.editorActions}>
        <Button type="submit" loading={save.isPending}>
          Save profile
        </Button>
      </div>
    </form>
  );
}
