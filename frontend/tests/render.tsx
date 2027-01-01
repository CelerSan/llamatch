import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import App from "../src/App.tsx";
import AuthProvider from "../src/auth/AuthProvider.tsx";
import ChatStreamsProvider from "../src/chat/ChatStreamsProvider.tsx";
import ToastProvider from "../src/components/ui/ToastProvider.tsx";
import { NETWORK_MODE } from "../src/queryClient.ts";
import LanguageSync from "../src/i18n/LanguageSync.tsx";
import UnsavedChangesProvider from "../src/unsaved/UnsavedChangesProvider.tsx";
import ThemeSync from "../src/theme/ThemeSync.tsx";

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
}

/** Renders the whole application at `path`, like a browser opening that address. */
export function renderAppAt(path: string) {
  // A fresh cache per test, without retries, so tests never influence each other.
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, networkMode: NETWORK_MODE }, mutations: { retry: false, networkMode: NETWORK_MODE } },
  });
  const router = createMemoryRouter(
    [
      {
        path: "*",
        element: (
          <>
            <AuthProvider>
              <ThemeSync />
              <LanguageSync />
              <ToastProvider>
                <ChatStreamsProvider>
                  <UnsavedChangesProvider>
                    <App />
                  </UnsavedChangesProvider>
                </ChatStreamsProvider>
              </ToastProvider>
            </AuthProvider>
            <LocationProbe />
          </>
        ),
      },
    ],
    { initialEntries: [path] },
  );
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

/** Name of the button « + » of the message input (menu of the additions and tools). */
export const PLUS = /^Ajouter(, outils modifiés)?$/;

/** Name of the button at the bottom of the sidebar: who is logged in, and the menu of the
 * account. */
export const USER_MENU = / @\w+$/;

/** Name of the button at the top right of a conversation: its title and the "…" menu. */
export const HEADER_MENU = /, actions de la conversation$/;
