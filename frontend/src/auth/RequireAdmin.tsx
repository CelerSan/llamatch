import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import { useAuth } from "./AuthContext.ts";

export default function RequireAdmin({ children }: { children: ReactNode }) {
  const { t } = useTranslation("auth");
  const { user } = useAuth();
  if (user?.role !== "admin") {
    return (
      <main className="mx-auto max-w-xl px-6 py-16 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">
          {t("admin_only.title")}
        </h1>
        <p className="mt-2 text-fg-muted">{t("admin_only.text")}</p>
      </main>
    );
  }
  return children;
}
