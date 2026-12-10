import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef } from "react";
import { ToastProvider, useToast } from "../components/toast/ToastProvider";
import { SettingsProvider } from "../lib/settings";

/**
 * The server redirects back with ?notice=… after the Meta OAuth flow. Read it once and remove
 * it from the URL, so a reload doesn't show it again.
 */
export function takeNoticeFromUrl(): string | null {
  const url = new URL(window.location.href);
  const notice = url.searchParams.get("notice");
  if (notice) {
    url.searchParams.delete("notice");
    window.history.replaceState(window.history.state, "", url);
  }
  return notice;
}

function InitialNotice({ message }: { message: string | null }) {
  const toast = useToast();
  const shown = useRef(false);
  useEffect(() => {
    if (message && !shown.current) {
      shown.current = true;
      toast.show(message);
    }
  }, [message, toast]);
  return null;
}

export function Providers({
  queryClient,
  notice = null,
  children
}: {
  queryClient: QueryClient;
  notice?: string | null;
  children: ReactNode;
}) {
  return (
    <QueryClientProvider client={queryClient}>
      <SettingsProvider>
        <ToastProvider>
          <InitialNotice message={notice} />
          {children}
        </ToastProvider>
      </SettingsProvider>
    </QueryClientProvider>
  );
}
