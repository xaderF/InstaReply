import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "../api/client";

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        // Retry network blips and server errors, not "you asked for something invalid".
        retry: (failures, error) =>
          failures < 2 && !(error instanceof ApiError && error.status < 500)
      },
      mutations: { retry: false }
    }
  });
}
