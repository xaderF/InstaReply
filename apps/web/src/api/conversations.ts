import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "./client";
import { queryKeys } from "./keys";
import { usePollInterval } from "./live";
import type { ConversationListResponse, ConversationSummary } from "./types";

export const CONVERSATIONS_PAGE_SIZE = 30;
const POLL_MS = 15_000;

/** Conversations, most recent activity first. */
export function useConversations(search: string, limit = CONVERSATIONS_PAGE_SIZE) {
  const refetchInterval = usePollInterval(POLL_MS);
  return useInfiniteQuery({
    queryKey: [...queryKeys.conversations(search), limit],
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (search) params.set("search", search);
      if (pageParam) params.set("cursor", pageParam);
      return api<ConversationListResponse>(`/api/conversations?${params}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
    refetchInterval
  });
}

export function useConversation(threadId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.conversation(threadId ?? ""),
    queryFn: ({ signal }) => api<ConversationSummary>(`/api/conversations/${threadId}`, { signal }),
    enabled: Boolean(threadId)
  });
}
