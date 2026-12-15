import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post } from "./client";
import { queryKeys } from "./keys";
import type { JobsSummary } from "./types";

/** Background job counts and failures. Polled: jobs change without a live event. */
export function useJobs() {
  return useQuery({
    queryKey: queryKeys.jobs,
    queryFn: () => api<JobsSummary>("/api/jobs"),
    refetchInterval: 15_000
  });
}

export function useRetryJob() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => post<{ ok: true }>(`/api/jobs/${id}/retry`),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.jobs })
  });
}
