import { type FormEvent, useState } from "react";
import {
  type ManualConnectionInput,
  useConsoleState,
  useDisconnect,
  useManualConnect
} from "../../api/console";
import { ConnectionBadge } from "../../components/domain/badges";
import { useToast } from "../../components/toast/ToastProvider";
import {
  Button,
  ButtonLink,
  Card,
  ErrorState,
  Field,
  PageHeader,
  Spinner
} from "../../components/ui";
import { formatDateTime } from "../../lib/format";
import styles from "./ConnectionPage.module.css";

const EMPTY_FORM: ManualConnectionInput = {
  accessToken: "",
  igBusinessAccountId: "",
  pageId: "",
  pageName: ""
};

export function ConnectionPage() {
  const state = useConsoleState();
  const disconnect = useDisconnect();
  const manual = useManualConnect();
  const toast = useToast();
  const [form, setForm] = useState(EMPTY_FORM);

  if (state.isPending) return <Spinner label="Loading connection" />;
  if (state.isError) return <ErrorState error={state.error} onRetry={() => state.refetch()} />;

  const { connection, oauth, demo } = state.data;
  const connected = connection.status === "CONNECTED";

  const submitManual = (event: FormEvent) => {
    event.preventDefault();
    manual.mutate(form, {
      onSuccess: () => {
        toast.success("Instagram account connected.");
        setForm(EMPTY_FORM);
      },
      onError: toast.error
    });
  };

  const details: Array<[string, string]> = [
    ["Instagram business ID", connection.igBusinessAccountId ?? "—"],
    [
      "Facebook page",
      connection.pageName ? `${connection.pageName} (${connection.pageId ?? "?"})` : "—"
    ],
    ["Connected", formatDateTime(connection.connectedAt)],
    ["Access token", connection.hasAccessToken ? "Stored, encrypted" : "None"]
  ];

  return (
    <>
      <PageHeader
        title="Instagram"
        description="The Instagram business account InstaReply reads and replies from."
      />

      {demo.enabled && (
        <p className={styles.demo} role="note">
          This is a public demo, so connecting an account is turned off. Replies are recorded as if
          they were sent, but nothing reaches Instagram.
        </p>
      )}

      <Card
        title="Connection"
        actions={<ConnectionBadge status={connection.status} demo={demo.enabled} />}
      >
        <dl className={styles.details}>
          {details.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>

        {connection.lastError && <p className={styles.error}>Last error: {connection.lastError}</p>}

        {!demo.enabled && (
          <div className={styles.actions}>
            {oauth.ready ? (
              <ButtonLink variant="primary" href={oauth.startUrl}>
                {connected ? "Reconnect with Meta" : "Connect with Meta"}
              </ButtonLink>
            ) : (
              <p className="muted">
                To connect with Meta, set <code>META_APP_ID</code> and <code>META_APP_SECRET</code>{" "}
                on the server.
              </p>
            )}
            {connected && (
              <Button
                variant="danger"
                loading={disconnect.isPending}
                onClick={() => {
                  if (!window.confirm("Disconnect this Instagram account? Replies will stop."))
                    return;
                  disconnect.mutate(undefined, {
                    onSuccess: () => toast.show("Instagram account disconnected."),
                    onError: toast.error
                  });
                }}
              >
                Disconnect
              </Button>
            )}
          </div>
        )}
      </Card>

      {!demo.enabled && (
        <details className={styles.manual}>
          <summary>Connect manually with an access token (for local testing)</summary>
          <form className={styles.manualForm} onSubmit={submitManual}>
            <Field label="Access token" hint="Stored encrypted; never shown again.">
              <input
                type="password"
                autoComplete="off"
                required
                value={form.accessToken}
                onChange={(event) => setForm({ ...form, accessToken: event.target.value })}
              />
            </Field>
            <Field label="Instagram business account ID">
              <input
                required
                value={form.igBusinessAccountId}
                onChange={(event) => setForm({ ...form, igBusinessAccountId: event.target.value })}
              />
            </Field>
            <Field label="Page ID (optional)">
              <input
                value={form.pageId}
                onChange={(event) => setForm({ ...form, pageId: event.target.value })}
              />
            </Field>
            <Field label="Page name (optional)">
              <input
                value={form.pageName}
                onChange={(event) => setForm({ ...form, pageName: event.target.value })}
              />
            </Field>
            <div>
              <Button type="submit" loading={manual.isPending}>
                Save connection
              </Button>
            </div>
          </form>
        </details>
      )}

      {oauth.configuredRedirect && (
        <p className={`muted ${styles.redirect}`}>
          OAuth redirect URI: <code>{oauth.configuredRedirect}</code>
        </p>
      )}
    </>
  );
}
