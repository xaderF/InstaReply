import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "./client";
import { queryKeys } from "./keys";
import type { AnalyticsSummary } from "./types";

export function useAnalytics(range: { from: string; to: string; tz: string }) {
  return useQuery({
    queryKey: queryKeys.analytics(range.from, range.to, range.tz),
    queryFn: ({ signal }) =>
      api<AnalyticsSummary>(`/api/analytics/summary?${new URLSearchParams(range)}`, { signal }),
    // Keep showing the old range while the new one loads, instead of flashing a spinner.
    placeholderData: keepPreviousData,
    staleTime: 60_000
  });
}
