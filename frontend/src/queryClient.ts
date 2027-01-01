import { QueryClient } from "@tanstack/react-query";

/** "always": without internet, the browser says it is offline and calls would silently wait,
 * while Llamatch often runs on this machine or the local network. */
export const NETWORK_MODE = "always";

/** Shared server-data cache of the application (TanStack Query). */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        networkMode: NETWORK_MODE,
        // A 401 is handled by the auth layer; other errors are shown, not retried endlessly.
        retry: (count, error) => count < 1 && !(error instanceof Error && "status" in error),
        refetchOnWindowFocus: false,
      },
      mutations: { networkMode: NETWORK_MODE },
    },
  });
}
