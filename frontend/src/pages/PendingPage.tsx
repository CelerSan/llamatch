import { useTranslation } from "react-i18next";
import { useState } from "react";
import { getMe } from "../api/auth.ts";
import { useAuth } from "../auth/AuthContext.ts";
import { buttonClass } from "../components/ui.ts";

/** Shown to an account created by self-registration until an administrator approves it. */
export default function PendingPage() {
  const { t } = useTranslation(["auth", "common"]);
  const { user, setUser, logout } = useAuth();
  const [checking, setChecking] = useState(false);
  const [stillPending, setStillPending] = useState(false);

  async function checkAgain() {
    setChecking(true);
    try {
      const me = await getMe();
      setUser(me);
      setStillPending(me.role === "pending");
    } catch {
      setUser(null);
    } finally {
      setChecking(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg px-4 text-fg">
      <div className="w-full max-w-md space-y-4 rounded-2xl bg-surface p-8 text-center shadow-card">
        <h1 className="text-2xl font-semibold tracking-tight">{t("pending.title")}</h1>
        <p className="text-fg-muted">
          {t("pending.text", { name: user?.display_name ?? "" })}
        </p>
        {stillPending && (
          <p role="status" className="text-sm text-fg-muted">
            {t("pending.still")}
          </p>
        )}
        <div className="flex justify-center gap-3">
          <button type="button" onClick={checkAgain} disabled={checking} className={buttonClass}>
            {checking ? t("pending.checking") : t("pending.check")}
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="rounded-lg px-4 py-2 text-fg hover:bg-surface-hover"
          >
            {t("common:actions.logout")}
          </button>
        </div>
      </div>
    </main>
  );
}
