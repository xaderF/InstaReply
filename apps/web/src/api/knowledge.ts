import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, del, post, put } from "./client";
import { queryKeys } from "./keys";
import type {
  BusinessProfileView,
  ContactSegment,
  KnowledgeEntryBody,
  KnowledgeEntryView,
  KnowledgeListResponse,
  PreviewResponse
} from "./types";

export function useKnowledge() {
  return useQuery({
    queryKey: queryKeys.knowledge,
    queryFn: ({ signal }) => api<KnowledgeListResponse>("/api/knowledge", { signal })
  });
}

function useInvalidateKnowledge() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: queryKeys.knowledge });
}

/** Create when `id` is missing, otherwise update. */
export function useSaveKnowledgeEntry() {
  const invalidate = useInvalidateKnowledge();
  return useMutation({
    mutationFn: ({ id, ...body }: KnowledgeEntryBody & { id?: string }) =>
      id
        ? put<KnowledgeEntryView>(`/api/knowledge/${id}`, body)
        : post<KnowledgeEntryView>("/api/knowledge", body),
    onSuccess: invalidate
  });
}

export function useDeleteKnowledgeEntry() {
  const invalidate = useInvalidateKnowledge();
  return useMutation({
    mutationFn: (id: string) => del<{ ok: true }>(`/api/knowledge/${id}`),
    onSuccess: invalidate
  });
}

export function useBusinessProfile() {
  return useQuery({
    queryKey: queryKeys.businessProfile,
    queryFn: ({ signal }) => api<BusinessProfileView>("/api/business-profile", { signal })
  });
}

export function useSaveBusinessProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (profile: BusinessProfileView) =>
      put<BusinessProfileView>("/api/business-profile", profile),
    onSuccess: (saved) => {
      client.setQueryData(queryKeys.businessProfile, saved);
      // The profile counts towards the prompt budget shown with the entries.
      void client.invalidateQueries({ queryKey: queryKeys.knowledge });
    }
  });
}

/** Runs the whole drafting pipeline on a made-up message. Saves and sends nothing. */
export function usePreviewDraft() {
  return useMutation({
    mutationFn: (input: { text: string; segment: ContactSegment }) =>
      post<PreviewResponse>("/api/drafts/preview", input)
  });
}
