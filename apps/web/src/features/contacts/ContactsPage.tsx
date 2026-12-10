import { type FormEvent, useMemo, useState } from "react";
import { useConsoleState, useSetContactSegment } from "../../api/console";
import type { ContactSegment } from "../../api/types";
import { Avatar } from "../../components/domain/Avatar";
import { useToast } from "../../components/toast/ToastProvider";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  PageHeader,
  Spinner
} from "../../components/ui";
import { SEGMENT_DESCRIPTION, SEGMENT_LABEL, SEGMENTS } from "../../lib/labels";
import styles from "./ContactsPage.module.css";

function SegmentSelect({
  value,
  onChange,
  disabled,
  label
}: {
  value: ContactSegment;
  onChange: (segment: ContactSegment) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value as ContactSegment)}
    >
      {SEGMENTS.map((segment) => (
        <option key={segment} value={segment}>
          {SEGMENT_LABEL[segment]}
        </option>
      ))}
    </select>
  );
}

export function ContactsPage() {
  const state = useConsoleState();
  const setSegment = useSetContactSegment();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [newId, setNewId] = useState("");
  const [newSegment, setNewSegment] = useState<ContactSegment>("KNOWN");

  const contacts = useMemo(() => {
    const query = search.trim().toLowerCase();
    const all = state.data?.contacts ?? [];
    return query ? all.filter((c) => c.senderIgId.toLowerCase().includes(query)) : all;
  }, [state.data, search]);

  const save = (senderIgId: string, segment: ContactSegment, onDone?: () => void) =>
    setSegment.mutate(
      { senderIgId, segment },
      {
        onSuccess: () => {
          toast.success(`${senderIgId} is now ${SEGMENT_LABEL[segment]}.`);
          onDone?.();
        },
        onError: toast.error
      }
    );

  const addContact = (event: FormEvent) => {
    event.preventDefault();
    const id = newId.trim();
    if (id) save(id, newSegment, () => setNewId(""));
  };

  if (state.isPending) return <Spinner label="Loading contacts" />;
  if (state.isError) return <ErrorState error={state.error} onRetry={() => state.refetch()} />;

  return (
    <>
      <PageHeader
        title="Contacts"
        description="Put people into segments. Each segment has its own reply policy, e.g. VIPs always need your approval."
      />

      <div className={styles.segments}>
        {SEGMENTS.map((segment) => (
          <div key={segment} className={styles.segment}>
            <strong>{SEGMENT_LABEL[segment]}</strong>
            <span className="muted">{SEGMENT_DESCRIPTION[segment]}</span>
          </div>
        ))}
      </div>

      <Card title="Add or update a contact">
        <form className={styles.addForm} onSubmit={addContact}>
          <Field label="Instagram account ID">
            <input
              value={newId}
              onChange={(event) => setNewId(event.target.value)}
              placeholder="e.g. 17841400000000000"
              required
            />
          </Field>
          <Field label="Segment">
            <SegmentSelect label="Segment" value={newSegment} onChange={setNewSegment} />
          </Field>
          <Button type="submit" variant="primary" loading={setSegment.isPending}>
            Save
          </Button>
        </form>
      </Card>

      <Card
        className={styles.list}
        title={`${state.data.contacts.length} contacts`}
        actions={
          <input
            className={styles.search}
            type="search"
            placeholder="Search by ID"
            aria-label="Search contacts"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        }
        flush={contacts.length > 0}
      >
        {contacts.length === 0 ? (
          <EmptyState
            icon="☺"
            title={search ? "No matches" : "No contacts yet"}
            description={
              search
                ? "Try a different ID."
                : "People are added automatically as Strangers when they first message you."
            }
          />
        ) : (
          <table>
            <thead>
              <tr>
                <th>Account</th>
                <th className={styles.segmentColumn}>Segment</th>
              </tr>
            </thead>
            <tbody>
              {contacts.map((contact) => (
                <tr key={contact.senderIgId}>
                  <td>
                    <div className={styles.account}>
                      <Avatar id={contact.senderIgId} size={28} />
                      {contact.senderIgId}
                    </div>
                  </td>
                  <td>
                    <SegmentSelect
                      label={`Segment for ${contact.senderIgId}`}
                      value={contact.segment}
                      disabled={setSegment.isPending}
                      onChange={(segment) => save(contact.senderIgId, segment)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
