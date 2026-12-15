import { useMutation, useQueryClient } from "@tanstack/react-query";
import { post } from "./client";
import { queryKeys } from "./keys";

export type SimulateInput = { text: string } & (
  { senderIgId: string; username?: never } | { username: string; senderIgId?: never }
);

/** Pretend a customer sent a DM (demo and non-production servers). */
export function useSimulateDm() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: SimulateInput) =>
      post<{ ok: true; messageId: string; senderIgId: string }>("/api/demo/simulate", input),
    // Live updates bring the reply in; this covers a new contact and browsers without them.
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.contactsRoot }),
        client.invalidateQueries({ queryKey: queryKeys.consoleState })
      ])
  });
}
