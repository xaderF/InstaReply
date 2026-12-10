import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, del, post, put } from "./client";
import { queryKeys } from "./keys";
import type { RuleBody, RuleView } from "./types";

type RuleList = { items: RuleView[] };

export function useRules() {
  return useQuery({
    queryKey: queryKeys.rules,
    queryFn: ({ signal }) => api<RuleList>("/api/rules", { signal })
  });
}

function useInvalidateRules() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: queryKeys.rules });
}

/** Create when `id` is missing, otherwise update. */
export function useSaveRule() {
  const invalidate = useInvalidateRules();
  return useMutation({
    mutationFn: ({ id, ...body }: RuleBody & { id?: string }) =>
      id ? put<RuleView>(`/api/rules/${id}`, body) : post<RuleView>("/api/rules", body),
    onSuccess: invalidate
  });
}

export function useDeleteRule() {
  const invalidate = useInvalidateRules();
  return useMutation({
    mutationFn: (id: string) => del<{ ok: true }>(`/api/rules/${id}`),
    onSuccess: invalidate
  });
}

/** Moves the list into the new order right away and puts it back if the save fails. */
export function useReorderRules() {
  const client = useQueryClient();
  return useMutation<RuleList, Error, string[], RuleList | undefined>({
    mutationFn: (ids) => post<RuleList>("/api/rules/reorder", { ids }),
    onMutate: async (ids) => {
      await client.cancelQueries({ queryKey: queryKeys.rules });
      const previous = client.getQueryData<RuleList>(queryKeys.rules);
      if (previous) {
        const byId = new Map(previous.items.map((rule) => [rule.id, rule]));
        client.setQueryData<RuleList>(queryKeys.rules, {
          items: ids.flatMap((id, index) => {
            const rule = byId.get(id);
            return rule ? [{ ...rule, priority: index + 1 }] : [];
          })
        });
      }
      return previous;
    },
    onError: (_error, _ids, previous) => client.setQueryData(queryKeys.rules, previous),
    onSuccess: (list) => client.setQueryData(queryKeys.rules, list)
  });
}

/** Which rule would answer this message. Free: no AI call, nothing saved. */
export function useTestRule() {
  return useMutation({
    mutationFn: (input: { text: string; segment: string }) =>
      post<{ rule: RuleView | null }>("/api/rules/test", input)
  });
}
