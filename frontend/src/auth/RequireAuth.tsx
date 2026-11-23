import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import ForcePasswordPage from "../pages/ForcePasswordPage.tsx";
import PendingPage from "../pages/PendingPage.tsx";
import { useAuth } from "./AuthContext.ts";

/** Shows its children only to a logged-in, approved user whose password is not temporary.
 * Otherwise: /login (then back here), the "waiting for approval" page, or the forced
 * password change. */
export default function RequireAuth({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const location = useLocation();
  if (user === undefined) {
    return <p className="p-8 text-center text-fg-muted">{t("loading")}</p>;
  }
  if (user === null) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  if (user.role === "pending") return <PendingPage />;
  if (user.must_change_password) return <ForcePasswordPage />;
  return children;
}
