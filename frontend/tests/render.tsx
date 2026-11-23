import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import App from "../src/App.tsx";
import AuthProvider from "../src/auth/AuthProvider.tsx";
import ChatStreamsProvider from "../src/chat/ChatStreamsProvider.tsx";
import ToastProvider from "../src/components/ui/ToastProvider.tsx";
import LanguageSync from "../src/i18n/LanguageSync.tsx";
import ThemeSync from "../src/theme/ThemeSync.tsx";

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
}

/** Renders the whole application at `path`, like a browser opening that address. */
export function renderAppAt(path: string) {
  // A fresh cache per test, without retries, so tests never influence each other.
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <ThemeSync />
          <LanguageSync />
          <ToastProvider>
            <ChatStreamsProvider>
              <App />
            </ChatStreamsProvider>
          </ToastProvider>
        </AuthProvider>
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
