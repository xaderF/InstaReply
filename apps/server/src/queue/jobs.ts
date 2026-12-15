import type { ParsedWebhookJob } from "../types/meta";

/** Every kind of background job and its payload. */
export type JobPayloads = {
  /** One Instagram message from a webhook: store it, draft a reply, maybe send it. */
  "webhook.message": ParsedWebhookJob;
  /** Renew the Meta access token before it expires. */
  "connection.refreshToken": Record<string, never>;
};

export type JobName = keyof JobPayloads;

export type JobContext = { attempt: number; maxAttempts: number };

export type JobHandlers = {
  [N in JobName]: (payload: JobPayloads[N], context: JobContext) => Promise<void>;
};

export type EnqueueOptions = {
  /** Ignored if a job with this key was already enqueued (whatever its status). */
  dedupeKey?: string;
  runAt?: Date;
  maxAttempts?: number;
};

export interface JobQueue {
  readonly driver: "postgres" | "memory";
  /** Resolves once the job is stored, so a webhook can be acknowledged safely after it. */
  enqueue<N extends JobName>(
    name: N,
    payload: JobPayloads[N],
    options?: EnqueueOptions
  ): Promise<void>;
  start(handlers: JobHandlers): void;
  /** Stops taking jobs and waits (briefly) for the running ones to finish. */
  stop(): Promise<void>;
}

export const DEFAULT_MAX_ATTEMPTS = 5;

/** Wait before attempt n+1, after n failures: 5s, 30s, 2m, 10m, then 30m. */
const RETRY_DELAYS_MS = [5_000, 30_000, 120_000, 600_000, 1_800_000];

export function retryDelayMs(failedAttempts: number): number {
  const index = Math.min(Math.max(failedAttempts, 1), RETRY_DELAYS_MS.length) - 1;
  return RETRY_DELAYS_MS[index];
}
