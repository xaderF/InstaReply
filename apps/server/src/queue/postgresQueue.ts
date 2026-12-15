import { Prisma, PrismaClient } from "@prisma/client";
import type { FastifyBaseLogger } from "fastify";
import { metrics } from "../observability/metrics";
import { toErrorMessage } from "../utils/errors";
import {
  DEFAULT_MAX_ATTEMPTS,
  type EnqueueOptions,
  type JobHandlers,
  type JobName,
  type JobPayloads,
  type JobQueue,
  retryDelayMs
} from "./jobs";

type ClaimedJob = {
  id: string;
  name: string;
  payload: unknown;
  attempts: number;
  maxAttempts: number;
};

export type PostgresQueueOptions = {
  concurrency?: number;
  /** How often to look for due jobs when nothing woke the queue up. */
  pollIntervalMs?: number;
  /** A RUNNING job locked longer than this is assumed abandoned (the process died) and requeued. */
  staleAfterMs?: number;
  /** DONE jobs older than this are deleted. */
  keepDoneMs?: number;
  now?: () => Date;
};

/** A timestamp(3) column holds UTC; compare against UTC whatever the session's time zone. */
const utc = (date: Date) => Prisma.sql`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

/**
 * A durable job queue in Postgres. Jobs survive restarts; several server instances can share
 * one table because each claims jobs with FOR UPDATE SKIP LOCKED. A job that throws is retried
 * with backoff, then marked DEAD (visible, and retryable, under Settings → Background jobs).
 */
export class PostgresJobQueue implements JobQueue {
  readonly driver = "postgres" as const;
  private readonly concurrency: number;
  private readonly pollIntervalMs: number;
  private readonly staleAfterMs: number;
  private readonly keepDoneMs: number;
  private readonly now: () => Date;
  private handlers?: JobHandlers;
  private timer?: NodeJS.Timeout;
  private running = false;
  private polling: Promise<void> | null = null;
  private pollAgain = false;
  private lastHousekeeping = 0;
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly logger: FastifyBaseLogger,
    options: PostgresQueueOptions = {}
  ) {
    this.concurrency = options.concurrency ?? 1;
    this.pollIntervalMs = options.pollIntervalMs ?? 1_000;
    this.staleAfterMs = options.staleAfterMs ?? 5 * 60_000;
    this.keepDoneMs = options.keepDoneMs ?? 7 * 24 * 60 * 60_000;
    this.now = options.now ?? (() => new Date());
  }

  async enqueue<N extends JobName>(
    name: N,
    payload: JobPayloads[N],
    options: EnqueueOptions = {}
  ): Promise<void> {
    const now = this.now();
    const data = {
      name,
      payload: payload as Prisma.InputJsonValue,
      dedupeKey: options.dedupeKey ?? null,
      maxAttempts: options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
      runAt: options.runAt ?? now
    };
    if (data.dedupeKey) {
      // createMany's skipDuplicates is INSERT … ON CONFLICT DO NOTHING: no error, no duplicate.
      await this.prisma.job.createMany({ data: [data], skipDuplicates: true });
    } else {
      await this.prisma.job.create({ data });
    }
    this.wake();
  }

  start(handlers: JobHandlers): void {
    this.handlers = handlers;
    this.running = true;
    this.wake();
  }

  async stop(timeoutMs = 10_000): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    // A poll that's mid-claim may still start jobs; wait for it, then for every running job.
    const finished = (async () => {
      await this.polling;
      await Promise.allSettled([...this.inFlight]);
    })();
    const timeout = new Promise((resolve) => setTimeout(resolve, timeoutMs).unref?.());
    await Promise.race([finished, timeout]);
  }

  /** Look for work now (instead of at the next poll). */
  private wake(): void {
    if (!this.running) return;
    if (this.polling) {
      this.pollAgain = true;
      return;
    }
    this.polling = this.poll();
  }

  private schedule(): void {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.wake(), this.pollIntervalMs);
    this.timer.unref?.();
  }

  private async poll(): Promise<void> {
    try {
      do {
        this.pollAgain = false;
        await this.housekeeping();
        const free = this.concurrency - this.inFlight.size;
        if (free <= 0) break;
        const jobs = await this.claim(free);
        for (const job of jobs) this.track(this.run(job));
        if (jobs.length === free) this.pollAgain = true;
      } while (this.pollAgain && this.running);
    } catch (error) {
      this.logger.error({ error }, "Job queue poll failed");
    } finally {
      this.polling = null;
      this.schedule();
    }
  }

  private track(promise: Promise<void>): void {
    this.inFlight.add(promise);
    void promise.finally(() => {
      this.inFlight.delete(promise);
      this.wake();
    });
  }

  /** Atomically mark up to `limit` due jobs RUNNING; rows another worker holds are skipped. */
  private claim(limit: number): Promise<ClaimedJob[]> {
    const now = this.now();
    return this.prisma.$queryRaw<ClaimedJob[]>`
      UPDATE "Job"
      SET "status" = 'RUNNING', "lockedAt" = ${utc(now)}, "attempts" = "attempts" + 1,
          "updatedAt" = ${utc(now)}
      WHERE "id" IN (
        SELECT "id" FROM "Job"
        WHERE "status" = 'QUEUED' AND "runAt" <= ${utc(now)}
        ORDER BY "runAt", "createdAt"
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING "id", "name", "payload", "attempts", "maxAttempts"`;
  }

  private async run(job: ClaimedJob): Promise<void> {
    const handler = this.handlers?.[job.name as JobName] as
      | ((payload: unknown, context: { attempt: number; maxAttempts: number }) => Promise<void>)
      | undefined;
    const timer = metrics.jobDuration.startTimer({ name: job.name });
    try {
      if (!handler) throw new Error(`No handler for job "${job.name}"`);
      await handler(job.payload, { attempt: job.attempts, maxAttempts: job.maxAttempts });
      timer();
      metrics.jobs.inc({ name: job.name, outcome: "done" });
      await this.prisma.job.update({
        where: { id: job.id },
        data: { status: "DONE", lockedAt: null, finishedAt: this.now(), lastError: null }
      });
    } catch (error) {
      timer();
      await this.fail(job, error).catch((updateError: unknown) =>
        this.logger.error({ error: updateError, jobId: job.id }, "Couldn't record job failure")
      );
    }
  }

  private async fail(job: ClaimedJob, error: unknown): Promise<void> {
    const message = toErrorMessage(error).slice(0, 2_000);
    const dead = job.attempts >= job.maxAttempts;
    const now = this.now();
    await this.prisma.job.update({
      where: { id: job.id },
      data: dead
        ? { status: "DEAD", lockedAt: null, lastError: message, finishedAt: now }
        : {
            status: "QUEUED",
            lockedAt: null,
            lastError: message,
            runAt: new Date(now.getTime() + retryDelayMs(job.attempts))
          }
    });
    metrics.jobs.inc({ name: job.name, outcome: dead ? "dead" : "retry" });
    const log = { jobId: job.id, name: job.name, attempt: job.attempts, error: message };
    if (dead) this.logger.error(log, "Job failed for the last time; marked DEAD");
    else this.logger.warn(log, "Job failed; will retry");
  }

  /** At most once a minute: requeue jobs whose worker died, and delete old finished ones. */
  private async housekeeping(): Promise<void> {
    const now = this.now();
    if (now.getTime() - this.lastHousekeeping < 60_000) return;
    this.lastHousekeeping = now.getTime();
    const stale = await this.prisma.job.updateMany({
      where: { status: "RUNNING", lockedAt: { lt: new Date(now.getTime() - this.staleAfterMs) } },
      data: { status: "QUEUED", lockedAt: null, runAt: now }
    });
    if (stale.count > 0) this.logger.warn({ count: stale.count }, "Requeued abandoned jobs");
    await this.prisma.job.deleteMany({
      where: { status: "DONE", finishedAt: { lt: new Date(now.getTime() - this.keepDoneMs) } }
    });
  }
}
