import type { FastifyBaseLogger } from "fastify";
import { metrics } from "../observability/metrics";
import { toErrorMessage } from "../utils/errors";
import { InMemoryQueue } from "./inMemoryQueue";
import {
  DEFAULT_MAX_ATTEMPTS,
  type EnqueueOptions,
  type JobHandlers,
  type JobName,
  type JobPayloads,
  type JobQueue,
  retryDelayMs
} from "./jobs";

type Entry = { name: JobName; payload: unknown; attempt: number; maxAttempts: number };

/**
 * QUEUE_DRIVER=memory: the same interface without a database table. Jobs are lost on restart
 * and nothing shows under Background jobs; useful for tests and quick local runs.
 */
export class MemoryJobQueue implements JobQueue {
  readonly driver = "memory" as const;
  private readonly queue: InMemoryQueue<Entry>;
  private readonly seen = new Set<string>();
  private readonly timers = new Set<NodeJS.Timeout>();
  private handlers?: JobHandlers;

  constructor(
    private readonly logger: FastifyBaseLogger,
    options: { retries?: boolean; retryDelayMs?: (failedAttempts: number) => number } = {}
  ) {
    const retries = options.retries ?? true;
    const delayFor = options.retryDelayMs ?? retryDelayMs;
    this.queue = new InMemoryQueue<Entry>({
      concurrency: 1,
      onError: (error, entry) => {
        const log = { name: entry.name, attempt: entry.attempt, error: toErrorMessage(error) };
        const dead = !retries || entry.attempt >= entry.maxAttempts;
        metrics.jobs.inc({ name: entry.name, outcome: dead ? "dead" : "retry" });
        if (dead) {
          this.logger.error(log, "Job failed for the last time");
          return;
        }
        this.logger.warn(log, "Job failed; will retry");
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          this.queue.enqueue({ ...entry, attempt: entry.attempt + 1 });
        }, delayFor(entry.attempt));
        timer.unref?.();
        this.timers.add(timer);
      }
    });
  }

  async enqueue<N extends JobName>(
    name: N,
    payload: JobPayloads[N],
    options: EnqueueOptions = {}
  ): Promise<void> {
    if (options.dedupeKey) {
      if (this.seen.has(options.dedupeKey)) return;
      this.seen.add(options.dedupeKey);
    }
    const entry = {
      name,
      payload,
      attempt: 1,
      maxAttempts: options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
    };
    const delay = options.runAt ? options.runAt.getTime() - Date.now() : 0;
    if (delay <= 0) return this.queue.enqueue(entry);
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.queue.enqueue(entry);
    }, delay);
    timer.unref?.();
    this.timers.add(timer);
  }

  start(handlers: JobHandlers): void {
    this.handlers = handlers;
    this.queue.start(async (entry) => {
      const handler = this.handlers?.[entry.name] as
        | ((payload: unknown, context: { attempt: number; maxAttempts: number }) => Promise<void>)
        | undefined;
      if (!handler) throw new Error(`No handler for job "${entry.name}"`);
      const timer = metrics.jobDuration.startTimer({ name: entry.name });
      try {
        await handler(entry.payload, { attempt: entry.attempt, maxAttempts: entry.maxAttempts });
      } finally {
        timer();
      }
      metrics.jobs.inc({ name: entry.name, outcome: "done" });
    });
  }

  async stop(): Promise<void> {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }
}
