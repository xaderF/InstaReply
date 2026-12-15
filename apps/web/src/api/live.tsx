import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { queryKeys } from "./keys";

/**
 * Live updates over Server-Sent Events (GET /api/events). Each event invalidates the queries
 * it affects, so the page refetches just what changed. While the stream is down, the inbox
 * falls back to polling.
 */

export type LiveStatus = "connecting" | "live" | "reconnecting" | "offline";

const LiveContext = createContext<LiveStatus>("offline");

export function LiveUpdatesProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [status, setStatus] = useState<LiveStatus>(() =>
    typeof EventSource === "undefined" ? "offline" : "connecting"
  );

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource("/api/events");
    let connectedBefore = false;

    const invalidate = (...keys: ReadonlyArray<readonly string[]>) => {
      for (const queryKey of keys) void client.invalidateQueries({ queryKey });
    };

    // "ready" arrives on every (re)connection. Events missed while disconnected aren't
    // replayed, so after a reconnect everything is refetched.
    source.addEventListener("ready", () => {
      setStatus("live");
      if (connectedBefore) void client.invalidateQueries();
      connectedBefore = true;
    });
    source.addEventListener("draft.created", () =>
      invalidate(
        queryKeys.draftsRoot,
        queryKeys.draftCounts,
        queryKeys.analyticsRoot,
        queryKeys.conversationsRoot
      )
    );
    source.addEventListener("draft.updated", () =>
      invalidate(
        queryKeys.draftsRoot,
        queryKeys.draftCounts,
        queryKeys.threadsRoot,
        queryKeys.conversationsRoot
      )
    );
    source.addEventListener("message.received", () =>
      invalidate(
        queryKeys.consoleState,
        queryKeys.threadsRoot,
        queryKeys.conversationsRoot,
        queryKeys.contactsRoot
      )
    );
    source.addEventListener("connection.updated", () => invalidate(queryKeys.consoleState));

    source.onerror = () => {
      // The browser retries on its own while readyState is CONNECTING. CLOSED means it gave
      // up (e.g. the session expired, so the stream got a 401): polling takes over and its
      // next request sends you to sign in.
      setStatus(source.readyState === EventSource.CLOSED ? "offline" : "reconnecting");
    };

    return () => source.close();
  }, [client]);

  return <LiveContext.Provider value={status}>{children}</LiveContext.Provider>;
}

export function useLiveStatus(): LiveStatus {
  return useContext(LiveContext);
}

/** Poll only while live updates aren't available. */
export function usePollInterval(ms: number): number | false {
  return useLiveStatus() === "live" ? false : ms;
}
