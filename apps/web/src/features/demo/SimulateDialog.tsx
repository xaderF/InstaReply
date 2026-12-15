import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import { useContacts } from "../../api/contacts";
import { useSimulateDm } from "../../api/demo";
import { useToast } from "../../components/toast/ToastProvider";
import { Button, Dialog, Field, SegmentedControl } from "../../components/ui";
import { MAX_REPLY_LENGTH } from "../../lib/format";
import { SEGMENT_LABEL } from "../../lib/labels";
import { displayName } from "../../lib/people";
import styles from "./SimulateDialog.module.css";

/** Ready-made messages, each showing a different path through the pipeline. */
export const SAMPLES = [
  {
    text: "Hi! How much is the large tote?",
    shows: "Pricing rule: Strangers get it automatically"
  },
  { text: "Where's my delivery? It's been a week", shows: "Shipping rule" },
  {
    text: "My bag arrived damaged, I want a refund",
    shows: "Refund rule. Send it as a VIP to see it held for you"
  },
  {
    text: "Do you ship to Canada, and how long does it take?",
    shows: "No rule matches: the AI answers from your business facts"
  }
] as const;

const NEW_NAMES = ["taylor.shops", "rio.wears", "june_finds", "mika.makes", "sol.studio"];

type From = "new" | "existing";

export function SimulateDialog({ onClose }: { onClose: () => void }) {
  const simulate = useSimulateDm();
  const contacts = useContacts("", "");
  const toast = useToast();
  const navigate = useNavigate();
  const [from, setFrom] = useState<From>("new");
  const [username, setUsername] = useState(
    () => NEW_NAMES[Math.floor(Math.random() * NEW_NAMES.length)]
  );
  const [senderIgId, setSenderIgId] = useState("");
  const [text, setText] = useState<string>(SAMPLES[0].text);

  const people = contacts.data?.pages[0]?.items ?? [];
  const chosen = senderIgId || people[0]?.senderIgId || "";
  const validUsername = /^[a-zA-Z0-9._]{1,30}$/.test(username);
  const canSend =
    Boolean(text.trim()) &&
    text.length <= MAX_REPLY_LENGTH &&
    (from === "new" ? validUsername : Boolean(chosen)) &&
    !simulate.isPending;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSend) return;
    const input =
      from === "new" ? { username, text: text.trim() } : { senderIgId: chosen, text: text.trim() };
    simulate.mutate(input, {
      onSuccess: () => {
        const who =
          from === "new"
            ? `@${username.toLowerCase()}`
            : displayName(chosen, people.find((p) => p.senderIgId === chosen)?.username);
        toast.success(`Message from ${who} received. Its reply appears in a moment.`);
        onClose();
        navigate("/conversations");
      },
      onError: toast.error
    });
  };

  return (
    <Dialog
      title="Simulate a DM"
      description="Pretend a customer messaged you. It goes through the real pipeline: signed webhook, queue, rules or AI, your reply policy, then the inbox."
      onClose={onClose}
    >
      <form className={styles.form} onSubmit={submit}>
        <Field label="From">
          <SegmentedControl<From>
            label="From"
            value={from}
            onChange={setFrom}
            options={[
              { value: "new", label: "New customer" },
              { value: "existing", label: "Existing contact" }
            ]}
          />
        </Field>

        {from === "new" ? (
          <Field
            label="Their Instagram username"
            error={validUsername ? undefined : "Letters, numbers, dots and underscores only"}
            hint="New customers are Strangers, so their policy applies."
          >
            <input value={username} onChange={(event) => setUsername(event.target.value)} />
          </Field>
        ) : (
          <Field label="Contact" hint="Their segment's policy decides what happens.">
            <select value={chosen} onChange={(event) => setSenderIgId(event.target.value)}>
              {people.map((person) => (
                <option key={person.senderIgId} value={person.senderIgId}>
                  {displayName(person.senderIgId, person.username)} ·{" "}
                  {SEGMENT_LABEL[person.segment]}
                </option>
              ))}
            </select>
          </Field>
        )}

        <Field label="Message">
          <textarea rows={3} value={text} onChange={(event) => setText(event.target.value)} />
        </Field>

        <div className={styles.samples} role="group" aria-label="Sample messages">
          {SAMPLES.map((sample) => (
            <button
              key={sample.text}
              type="button"
              className={styles.sample}
              aria-pressed={text === sample.text}
              onClick={() => setText(sample.text)}
            >
              <span className={styles.sampleText}>“{sample.text}”</span>
              <span className={styles.sampleShows}>{sample.shows}</span>
            </button>
          ))}
        </div>

        <footer className={styles.footer}>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!canSend} loading={simulate.isPending}>
            Send message
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}
