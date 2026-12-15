import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post } from "./client";
import { queryKeys } from "./keys";
import type {
  ConnectionView,
  ConsoleStateView,
  ContactSegment,
  ContactView,
  PolicyView
} from "./types";

/** Connection, policies and account-wide totals. */
export function useConsoleState() {
  return useQuery({
    queryKey: queryKeys.consoleState,
    queryFn: ({ signal }) => api<ConsoleStateView>("/api/app/state", { signal })
  });
}

function useInvalidateState() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: queryKeys.consoleState });
}

export function useSavePolicy() {
  const invalidate = useInvalidateState();
  return useMutation({
    mutationFn: (policy: PolicyView) =>
      post<{ ok: true; policy: PolicyView }>("/api/app/policy", {
        ...policy,
        template: policy.template ?? ""
      }),
    onSuccess: invalidate
  });
}

export function useSetContactSegment() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { senderIgId: string; segment: ContactSegment }) =>
      post<{ ok: true; contact: ContactView }>("/api/app/contact-segment", input),
    // A segment shows up on contacts, conversations, drafts and the policy counts.
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.consoleState }),
        client.invalidateQueries({ queryKey: queryKeys.contactsRoot }),
        client.invalidateQueries({ queryKey: queryKeys.conversationsRoot }),
        client.invalidateQueries({ queryKey: queryKeys.draftsRoot })
      ])
  });
}

export type ManualConnectionInput = {
  accessToken: string;
  igBusinessAccountId: string;
  pageId?: string;
  pageName?: string;
};

export function useManualConnect() {
  const invalidate = useInvalidateState();
  return useMutation({
    mutationFn: (input: ManualConnectionInput) =>
      post<{ ok: true; connection: ConnectionView }>("/api/app/connection/manual", input),
    onSuccess: invalidate
  });
}

export function useDisconnect() {
  const invalidate = useInvalidateState();
  return useMutation({
    mutationFn: () =>
      post<{ ok: true; connection: ConnectionView }>("/api/app/connection/disconnect"),
    onSuccess: invalidate
  });
}
