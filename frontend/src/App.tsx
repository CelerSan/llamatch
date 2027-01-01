import { useTranslation } from "react-i18next";
import { lazy, Suspense, useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { onServerBack, watchServer } from "./api/serverLink.ts";
import { getSetupStatus } from "./api/setup.ts";
import { useAuth } from "./auth/AuthContext.ts";
import RequireAuth from "./auth/RequireAuth.tsx";
import AppLayout from "./layout/AppLayout.tsx";
import AccountPage from "./pages/AccountPage.tsx";
import AdminLayout from "./pages/admin/AdminLayout.tsx";
import AudioPage from "./pages/admin/AudioPage.tsx";
import AuditPage from "./pages/admin/AuditPage.tsx";
import EmbeddingsPage from "./pages/admin/EmbeddingsPage.tsx";
import ModelsPage from "./pages/admin/ModelsPage.tsx";
import ProvidersPage from "./pages/admin/ProvidersPage.tsx";
import SettingsPage from "./pages/admin/SettingsPage.tsx";
import McpPage from "./pages/admin/McpPage.tsx";
import ToolsPage from "./pages/admin/ToolsPage.tsx";
import UsersPage from "./pages/admin/UsersPage.tsx";
import ConversationPage from "./pages/ConversationPage.tsx";
import LoginPage from "./pages/LoginPage.tsx";
import HomePage from "./pages/HomePage.tsx";
import ImportPage from "./pages/ImportPage.tsx";
import CommandsPage from "./pages/CommandsPage.tsx";
import DocumentsPage from "./pages/DocumentsPage.tsx";
import PersonasPage from "./pages/PersonasPage.tsx";
import RegisterPage from "./pages/RegisterPage.tsx";
import SettingsLayout from "./pages/SettingsLayout.tsx";
import SetupPage from "./pages/SetupPage.tsx";
import WorkspaceSettingsPage from "./pages/WorkspaceSettingsPage.tsx";
import WorkspacesProvider from "./workspaces/WorkspacesProvider.tsx";

// Development tool only: in the production build this is `null` and the page's code is left
// out of the bundle.
const DesignPage = import.meta.env.DEV ? lazy(() => import("./pages/DesignPage.tsx")) : null;

type SetupState = "loading" | "needed" | "done";

export default function App() {
  const { t } = useTranslation();
  const { setUser } = useAuth();
  const [setup, setSetup] = useState<SetupState>("loading");

  // What could not be read while the server was down is read again when it is back.
  const queryClient = useQueryClient();
  useEffect(() => {
    const stop = watchServer();
    const unsubscribe = onServerBack(
      () => void queryClient.refetchQueries({ type: "active", predicate: (query) => query.state.status === "error" }),
    );
    return () => {
      unsubscribe();
      stop();
    };
  }, [queryClient]);

  useEffect(() => {
    let cancelled = false;
    getSetupStatus()
      .then((status) => {
        if (!cancelled) setSetup(status.needs_setup ? "needed" : "done");
      })
      .catch(() => {
        // Backend unreachable: the login page shows a red status badge.
        if (!cancelled) setSetup("done");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (setup === "loading") {
    return <p className="p-8 text-center text-fg-muted">{t("loading")}</p>;
  }

  if (setup === "needed") {
    return (
      <Routes>
        <Route
          path="/setup"
          element={
            <SetupPage
              onDone={(user) => {
                setUser(user);
                setSetup("done");
              }}
            />
          }
        />
        <Route path="*" element={<Navigate to="/setup" replace />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/setup" element={<Navigate to="/" replace />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route
        element={
          <RequireAuth>
            <WorkspacesProvider>
              <AppLayout />
            </WorkspacesProvider>
          </RequireAuth>
        }
      >
        <Route index element={<HomePage />} />
        <Route path="w/:workspaceId" element={<HomePage />} />
        <Route path="w/:workspaceId/c/:conversationId" element={<ConversationPage />} />
        <Route path="w/:workspaceId/documents" element={<DocumentsPage />} />
        <Route path="w/:workspaceId/settings" element={<WorkspaceSettingsPage />} />
        {/* Addresses from before the workspaces: the page then moves to the full one. */}
        <Route path="c/:conversationId" element={<ConversationPage />} />
        {DesignPage && (
          <Route
            path="design"
            element={
              <Suspense fallback={null}>
                <DesignPage />
              </Suspense>
            }
          />
        )}
        <Route element={<SettingsLayout />}>
          <Route path="settings/personas" element={<PersonasPage />} />
          <Route path="settings/commands" element={<CommandsPage />} />
          <Route path="import" element={<ImportPage />} />
          <Route path="account" element={<AccountPage />} />
          <Route path="admin" element={<AdminLayout />}>
            <Route index element={<Navigate to="/admin/users" replace />} />
            <Route path="users" element={<UsersPage />} />
            <Route path="providers" element={<ProvidersPage />} />
            <Route path="models" element={<ModelsPage />} />
            <Route path="embeddings" element={<EmbeddingsPage />} />
            <Route path="tools" element={<ToolsPage />} />
            <Route path="mcp" element={<McpPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="audio" element={<AudioPage />} />
            <Route path="audit" element={<AuditPage />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
