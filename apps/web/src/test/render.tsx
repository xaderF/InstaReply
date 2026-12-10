import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router";
import { Providers } from "../app/Providers";
import { createQueryClient } from "../app/queryClient";

/** Render with the app's real providers and a fresh query client (no retries). */
export function renderWithApp(ui: ReactElement, { route = "/" }: { route?: string } = {}) {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  return {
    queryClient,
    ...render(
      <Providers queryClient={queryClient}>
        <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
      </Providers>
    )
  };
}

type Handler = (request: { method: string; url: string; body: unknown }) => {
  status?: number;
  body?: unknown;
};

/** Replace fetch with a route handler and record every call. */
export function mockApi(handler: Handler) {
  const calls: Array<{ method: string; url: string; body: unknown }> = [];
  const fetchMock = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const request = {
      method: init.method ?? "GET",
      url: String(input),
      body: init.body ? JSON.parse(String(init.body)) : undefined
    };
    calls.push(request);
    const { status = 200, body = {} } = handler(request);
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" }
    });
  };
  globalThis.fetch = fetchMock as typeof fetch;
  return calls;
}
