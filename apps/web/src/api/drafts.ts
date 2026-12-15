import {
  type InfiniteData,
  type QueryClient,
  type QueryKey,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient
} from "@tanstack/react-query";
import { api, isConflict, post } from "./client";
import { queryKeys } from "./keys";
import { usePollInterval } from "./live";
import type { DraftCounts, DraftListResponse, DraftStatus, DraftView, MessageView } from "./types";

/** While live updates are unavailable, the inbox polls this often. */
export const INBOX_POLL_MS = 15_000;
export const PAGE_SIZE = 20;

type DraftPages = InfiniteData<DraftListResponse, string | null>;

export function useDrafts(status: DraftStatus | undefined, threadId?: string) {
  const refetchInterval = usePollInterval(INBOX_POLL_MS);
  return useInfiniteQuery({
    queryKey: queryKeys.drafts(status, threadId),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (status) params.set("status", status);
      if (threadId) params.set("threadId", threadId);
      if (pageParam) params.set("cursor", pageParam);
      return api<DraftListResponse>(`/api/drafts?${params}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval
  });
}

export function useDraftCounts() {
  const refetchInterval = usePollInterval(INBOX_POLL_MS);
  return useQuery({
    queryKey: queryKeys.draftCounts,
    queryFn: ({ signal }) => api<DraftCounts>("/api/drafts/counts", { signal }),
    refetchInterval
  });
}

export function useThreadMessages(threadId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.thread(threadId),
    queryFn: ({ signal }) =>
      api<{ items: MessageView[] }>(`/api/threads/${threadId}/messages`, { signal }),
    enabled
  });
}

// ---- cache helpers ----

type Snapshot = {
  drafts: Array<[QueryKey, DraftPages | undefined]>;
  counts: DraftCounts | undefined;
};

function updateDraftLists(client: QueryClient, update: (items: DraftView[]) => DraftView[]): void {
  client.setQueriesData<DraftPages>({ queryKey: queryKeys.draftsRoot }, (data) =>
    data
      ? { ...data, pages: data.pages.map((page) => ({ ...page, items: update(page.items) })) }
      : data
  );
}

async function snapshot(client: QueryClient): Promise<Snapshot> {
  // Stop in-flight polls from overwriting the optimistic change.
  await client.cancelQueries({ queryKey: queryKeys.draftsRoot });
  await client.cancelQueries({ queryKey: queryKeys.draftCounts });
  return {
    drafts: client.getQueriesData<DraftPages>({ queryKey: queryKeys.draftsRoot }),
    counts: client.getQueryData<DraftCounts>(queryKeys.draftCounts)
  };
}

function restore(client: QueryClient, saved: Snapshot): void {
  for (const [key, data] of saved.drafts) client.setQueryData(key, data);
  client.setQueryData(queryKeys.draftCounts, saved.counts);
}

function removeOptimistically(client: QueryClient, draft: DraftView): void {
  updateDraftLists(client, (items) => items.filter((item) => item.id !== draft.id));
  client.setQueryData<DraftCounts>(queryKeys.draftCounts, (counts) => {
    if (!counts) return counts;
    if (draft.status === "PENDING") return { ...counts, pending: Math.max(0, counts.pending - 1) };
    if (draft.status === "FAILED") return { ...counts, failed: Math.max(0, counts.failed - 1) };
    return counts;
  });
}

export function refetchInbox(client: QueryClient): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.draftsRoot }),
    client.invalidateQueries({ queryKey: queryKeys.draftCounts }),
    client.invalidateQueries({ queryKey: queryKeys.consoleState }),
    client.invalidateQueries({ queryKey: queryKeys.threadsRoot }),
    client.invalidateQueries({ queryKey: queryKeys.conversationsRoot })
  ]);
}

// ---- actions ----

export type DraftActionResult = "done" | "already-handled";

/**
 * Send and Reject remove the card right away and put it back if the request fails. A 409
 * means someone else (another tab, a retry) handled it first, so the card stays gone.
 */
function useOptimisticDraftAction<TInput extends { draft: DraftView }>(
  request: (input: TInput) => Promise<unknown>
) {
  const client = useQueryClient();
  return useMutation<DraftActionResult, Error, TInput, Snapshot>({
    mutationFn: async (input) => {
      try {
        await request(input);
        return "done";
      } catch (error) {
        if (isConflict(error)) return "already-handled";
        throw error;
      }
    },
    onMutate: async ({ draft }) => {
      const saved = await snapshot(client);
      removeOptimistically(client, draft);
      return saved;
    },
    onError: (_error, _input, saved) => {
      if (saved) restore(client, saved);
    },
    onSettled: () => refetchInbox(client)
  });
}

export function useApproveDraft() {
  return useOptimisticDraftAction(({ draft, text }: { draft: DraftView; text?: string }) =>
    post<DraftView>(`/api/drafts/${draft.id}/approve`, text === undefined ? {} : { text })
  );
}

export function useRejectDraft() {
  return useOptimisticDraftAction(({ draft, reason }: { draft: DraftView; reason?: string }) =>
    post<DraftView>(`/api/drafts/${draft.id}/reject`, reason ? { reason } : {})
  );
}

/** Not optimistic: the new text comes from the server. The card shows a spinner meanwhile. */
export function useRegenerateDraft() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (draft: DraftView) => post<DraftView>(`/api/drafts/${draft.id}/regenerate`),
    onSuccess: (updated) => {
      updateDraftLists(client, (items) =>
        items.map((item) => (item.id === updated.id ? updated : item))
      );
      void client.invalidateQueries({ queryKey: queryKeys.draftCounts });
    },
    onError: () => refetchInbox(client)
  });
}
