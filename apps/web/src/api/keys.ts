import type { DraftStatus } from "./types";

/** Every React Query cache key in one place, so invalidation can't miss one. */
export const queryKeys = {
  consoleState: ["console-state"] as const,
  draftsRoot: ["drafts"] as const,
  drafts: (status: DraftStatus | undefined, threadId?: string) =>
    ["drafts", status ?? "ALL", threadId ?? "ALL_THREADS"] as const,
  draftCounts: ["draft-counts"] as const,
  jobs: ["jobs"] as const,
  threadsRoot: ["thread"] as const,
  thread: (threadId: string) => ["thread", threadId] as const,
  contactsRoot: ["contacts"] as const,
  contacts: (search: string, segment: string) => ["contacts", search, segment] as const,
  conversationsRoot: ["conversations"] as const,
  conversations: (search: string) => ["conversations", "list", search] as const,
  conversation: (threadId: string) => ["conversations", "one", threadId] as const,
  knowledge: ["knowledge"] as const,
  businessProfile: ["business-profile"] as const,
  rules: ["rules"] as const,
  analyticsRoot: ["analytics"] as const,
  analytics: (from: string, to: string, tz: string) => ["analytics", from, to, tz] as const
};
