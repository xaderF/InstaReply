import { JobStatus, Prisma, PrismaClient } from "@prisma/client";
import { ConflictError, NotFoundError } from "../http/errors";
import type { JobsSummary, JobView } from "../http/schemas";
import type { JobQueue } from "../queue/jobs";

const DEAD_LIST_LIMIT = 50;

/** Counts by state, plus the jobs that failed every attempt (for Settings → Background jobs). */
export async function summarizeJobs(
  prisma: PrismaClient,
  driver: JobQueue["driver"]
): Promise<JobsSummary> {
  const [grouped, retrying, dead] = await Promise.all([
    prisma.job.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.job.count({ where: { status: JobStatus.QUEUED, attempts: { gt: 0 } } }),
    prisma.job.findMany({
      where: { status: JobStatus.DEAD },
      orderBy: [{ finishedAt: "desc" }, { id: "desc" }],
      take: DEAD_LIST_LIMIT
    })
  ]);
  const count = (status: JobStatus) =>
    grouped.find((row) => row.status === status)?._count._all ?? 0;

  return {
    driver,
    counts: {
      queued: count(JobStatus.QUEUED) - retrying,
      running: count(JobStatus.RUNNING),
      retrying,
      dead: count(JobStatus.DEAD)
    },
    dead: await toViews(prisma, dead)
  };
}

/** Gives a DEAD job a fresh set of attempts. */
export async function retryJob(prisma: PrismaClient, id: string, now = new Date()): Promise<void> {
  const result = await prisma.job.updateMany({
    where: { id, status: JobStatus.DEAD },
    data: { status: JobStatus.QUEUED, attempts: 0, runAt: now, finishedAt: null, lockedAt: null }
  });
  if (result.count === 1) return;
  const exists = await prisma.job.findUnique({ where: { id }, select: { id: true } });
  if (!exists) throw new NotFoundError("Job not found");
  throw new ConflictError("Only failed jobs can be retried");
}

type JobRow = Prisma.JobGetPayload<object>;

async function toViews(prisma: PrismaClient, jobs: JobRow[]): Promise<JobView[]> {
  const senderIds = jobs
    .map((job) => (job.name === "webhook.message" ? payloadField(job, "senderId") : null))
    .filter((id): id is string => Boolean(id));
  const contacts = senderIds.length
    ? await prisma.contact.findMany({
        where: { senderIgId: { in: senderIds } },
        select: { senderIgId: true, username: true }
      })
    : [];
  const usernames = new Map(contacts.map((c) => [c.senderIgId, c.username]));

  return jobs.map((job) => ({
    id: job.id,
    name: job.name,
    label: describe(job, usernames),
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    lastError: job.lastError,
    createdAt: job.createdAt.toISOString(),
    finishedAt: job.finishedAt?.toISOString() ?? null
  }));
}

function describe(job: JobRow, usernames: Map<string, string | null>): string {
  if (job.name === "connection.refreshToken") return "Renew the Instagram access token";
  if (job.name === "webhook.message") {
    const sender = payloadField(job, "senderId") ?? "unknown sender";
    const username = usernames.get(sender);
    const text = payloadField(job, "text") ?? "";
    const preview = text.length > 60 ? `${text.slice(0, 57)}…` : text;
    return `Message from ${username ? `@${username}` : sender}${preview ? `: “${preview}”` : ""}`;
  }
  return job.name;
}

function payloadField(job: JobRow, field: string): string | null {
  const payload = job.payload;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const value = (payload as Record<string, unknown>)[field];
    return typeof value === "string" ? value : null;
  }
  return null;
}
