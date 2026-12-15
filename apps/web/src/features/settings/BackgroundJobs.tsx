import { useJobs, useRetryJob } from "../../api/jobs";
import { useToast } from "../../components/toast/ToastProvider";
import { Badge, Button, Card } from "../../components/ui";
import { timeAgo } from "../../lib/format";
import styles from "./SettingsPage.module.css";

/** The job queue's health: what's waiting, and anything that failed every attempt. */
export function BackgroundJobs() {
  const jobs = useJobs();
  const retry = useRetryJob();
  const toast = useToast();

  if (!jobs.data) {
    return (
      <Card title="Background jobs">
        <p className="muted">{jobs.isError ? "Couldn't load background jobs." : "Loading…"}</p>
      </Card>
    );
  }

  const { counts, dead, driver } = jobs.data;
  const stats: Array<[string, number]> = [
    ["Waiting", counts.queued],
    ["Running", counts.running],
    ["Retrying", counts.retrying],
    ["Failed", counts.dead]
  ];

  return (
    <Card
      title="Background jobs"
      actions={
        counts.dead > 0 ? (
          <Badge tone="danger">{counts.dead} failed</Badge>
        ) : (
          <Badge tone="success">Healthy</Badge>
        )
      }
    >
      <p className={`muted ${styles.intro}`}>
        Each incoming message is handled by a background job. One that fails is retried a few times
        with growing gaps (5s, 30s, 2m, …); if every attempt fails, it waits here for you.
      </p>

      {driver === "memory" ? (
        <p className="muted" role="note">
          Jobs are kept in memory on this server (QUEUE_DRIVER=memory), so nothing is listed here.
        </p>
      ) : (
        <>
          <dl className={styles.stats}>
            {stats.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>

          {dead.length > 0 && (
            <ul className={styles.jobs} aria-label="Failed jobs">
              {dead.map((job) => (
                <li key={job.id} className={styles.job}>
                  <div className={styles.jobText}>
                    <strong>{job.label}</strong>
                    <span className={styles.jobError}>{job.lastError ?? "No error recorded"}</span>
                    <span className="muted">
                      Failed {job.attempts} times · last {timeAgo(job.finishedAt)}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    loading={retry.isPending && retry.variables === job.id}
                    onClick={() =>
                      retry.mutate(job.id, {
                        onSuccess: () => toast.success("Job queued to run again."),
                        onError: toast.error
                      })
                    }
                  >
                    Retry
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}
