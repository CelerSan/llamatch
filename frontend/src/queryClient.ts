import { QueryClient } from "@tanstack/react-query";

/** Shared server-data cache of the application (TanStack Query). */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // A 401 is handled by the auth layer; other errors are shown, not retried endlessly.
        retry: (count, error) => count < 1 && !(error instanceof Error && "status" in error),
        refetchOnWindowFocus: false,
      },
    },
  });
}
