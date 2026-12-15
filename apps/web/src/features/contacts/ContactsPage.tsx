import { type FormEvent, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useConsoleState, useSetContactSegment } from "../../api/console";
import { useContacts } from "../../api/contacts";
import type { ContactSegment } from "../../api/types";
import { Avatar } from "../../components/domain/Avatar";
import { SegmentSelect } from "../../components/domain/SegmentSelect";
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
import { formatDateTime, timeAgo } from "../../lib/format";
import { SEGMENT_DESCRIPTION, SEGMENT_LABEL, SEGMENTS } from "../../lib/labels";
import { displayName } from "../../lib/people";
import { useDebounced } from "../../lib/useDebounced";
import { useNow } from "../../lib/useNow";
import styles from "./ContactsPage.module.css";

function parseSegment(value: string | null): ContactSegment | "" {
  return (SEGMENTS as readonly string[]).includes(value ?? "") ? (value as ContactSegment) : "";
}

export function ContactsPage() {
  const [params, setParams] = useSearchParams();
  const segmentFilter = parseSegment(params.get("segment"));
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search.trim());
  const contacts = useContacts(debouncedSearch, segmentFilter);
  const state = useConsoleState();
  const setSegment = useSetContactSegment();
  const toast = useToast();
  const now = useNow(60_000);
  const [newId, setNewId] = useState("");
  const [newSegment, setNewSegment] = useState<ContactSegment>("KNOWN");
  const [savingId, setSavingId] = useState<string | null>(null);

  const items = contacts.data?.pages.flatMap((page) => page.items) ?? [];
  const total = contacts.data?.pages[0]?.total ?? 0;
  const counts = state.data?.stats.segmentCounts;

  const save = (senderIgId: string, segment: ContactSegment, onDone?: () => void) => {
    setSavingId(senderIgId);
    setSegment.mutate(
      { senderIgId, segment },
      {
        onSuccess: () => {
          const contact = items.find((item) => item.senderIgId === senderIgId);
          toast.success(
            `${displayName(senderIgId, contact?.username)} is now ${SEGMENT_LABEL[segment]}.`
          );
          onDone?.();
        },
        onError: toast.error,
        onSettled: () => setSavingId(null)
      }
    );
  };

  const addContact = (event: FormEvent) => {
    event.preventDefault();
    const id = newId.trim();
    if (id) save(id, newSegment, () => setNewId(""));
  };

  const toggleFilter = (segment: ContactSegment) =>
    setParams(segmentFilter === segment ? {} : { segment });

  const filtered = Boolean(debouncedSearch || segmentFilter);
  const title = segmentFilter
    ? `${total} ${SEGMENT_LABEL[segmentFilter]} contact${total === 1 ? "" : "s"}`
    : `${total} contact${total === 1 ? "" : "s"}`;

  return (
    <>
      <PageHeader
        title="Contacts"
        description="Put people into segments. Each segment has its own reply policy, e.g. VIPs always need your approval."
      />

      <div className={styles.segments} role="group" aria-label="Filter by segment">
        {SEGMENTS.map((segment) => (
          <button
            key={segment}
            type="button"
            className={styles.segment}
            aria-pressed={segmentFilter === segment}
            onClick={() => toggleFilter(segment)}
          >
            <span className={styles.segmentHead}>
              <strong>{SEGMENT_LABEL[segment]}</strong>
              <span className={styles.segmentCount}>{counts ? counts[segment] : "–"}</span>
            </span>
            <span className="muted">{SEGMENT_DESCRIPTION[segment]}</span>
          </button>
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
          <Button
            type="submit"
            variant="primary"
            loading={setSegment.isPending && savingId === newId.trim()}
          >
            Save
          </Button>
        </form>
      </Card>

      <Card
        className={styles.list}
        title={contacts.isPending ? "Contacts" : title}
        actions={
          <div className={styles.listActions}>
            {segmentFilter && (
              <Button variant="ghost" size="sm" onClick={() => setParams({})}>
                Show all segments
              </Button>
            )}
            <input
              className={styles.search}
              type="search"
              placeholder="Search by name, @username or ID"
              aria-label="Search contacts"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        }
        flush={items.length > 0}
      >
        {contacts.isPending ? (
          <Spinner label="Loading contacts" />
        ) : contacts.isError ? (
          <ErrorState error={contacts.error} onRetry={() => contacts.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            icon="☺"
            title={filtered ? "No matches" : "No contacts yet"}
            description={
              filtered
                ? "Try a different search or segment."
                : "People are added automatically as Strangers when they first message you."
            }
          />
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Last message</th>
                  <th className={styles.segmentColumn}>Segment</th>
                </tr>
              </thead>
              <tbody>
                {items.map((contact) => (
                  <tr key={contact.senderIgId}>
                    <td>
                      <div className={styles.account}>
                        <Avatar
                          id={contact.senderIgId}
                          src={contact.profilePicUrl}
                          name={contact.username}
                          size={28}
                        />
                        <div className={styles.names}>
                          {contact.threadId ? (
                            <Link to={`/conversations/${contact.threadId}`}>
                              {displayName(contact.senderIgId, contact.username)}
                            </Link>
                          ) : (
                            <span>{displayName(contact.senderIgId, contact.username)}</span>
                          )}
                          {contact.name && <span className="muted">{contact.name}</span>}
                        </div>
                      </div>
                    </td>
                    <td className="muted" title={formatDateTime(contact.lastMessageAt)}>
                      {contact.lastMessageAt ? timeAgo(contact.lastMessageAt, now) : "Never"}
                    </td>
                    <td>
                      <SegmentSelect
                        label={`Segment for ${displayName(contact.senderIgId, contact.username)}`}
                        value={contact.segment}
                        disabled={savingId === contact.senderIgId}
                        onChange={(segment) => save(contact.senderIgId, segment)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {contacts.hasNextPage && (
              <div className={styles.more}>
                <Button
                  onClick={() => contacts.fetchNextPage()}
                  loading={contacts.isFetchingNextPage}
                >
                  Load more
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
    </>
  );
}
