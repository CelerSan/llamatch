import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import App from "./App.tsx";
import AuthProvider from "./auth/AuthProvider.tsx";
import ChatStreamsProvider from "./chat/ChatStreamsProvider.tsx";
import ToastProvider from "./components/ui/ToastProvider.tsx";
import { initI18n } from "./i18n/index.ts";
import LanguageSync from "./i18n/LanguageSync.tsx";
import "./index.css";
import { createQueryClient } from "./queryClient.ts";
import UnsavedChangesProvider from "./unsaved/UnsavedChangesProvider.tsx";
import { applyTheme, loadRememberedTheme } from "./theme/theme.ts";
import ThemeSync from "./theme/ThemeSync.tsx";

// The theme and the language of this browser, before anything is drawn (no flash).
applyTheme(loadRememberedTheme());
initI18n();

const root = document.getElementById("root");
if (!root) throw new Error("Root element #root not found");

const queryClient = createQueryClient();

// One route for everything: App has the addresses. This kind of router can hold a navigation
// back, which UnsavedChangesProvider needs.
const router = createBrowserRouter([
  {
    path: "*",
    element: (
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
    ),
  },
]);

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
