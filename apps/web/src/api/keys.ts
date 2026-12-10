import type { DraftStatus } from "./types";

/** Every React Query cache key in one place, so invalidation can't miss one. */
export const queryKeys = {
  consoleState: ["console-state"] as const,
  draftsRoot: ["drafts"] as const,
  drafts: (status: DraftStatus | undefined) => ["drafts", status ?? "ALL"] as const,
  draftCounts: ["draft-counts"] as const,
  thread: (threadId: string) => ["thread", threadId] as const
};
