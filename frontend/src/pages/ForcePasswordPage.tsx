import { useTranslation } from "react-i18next";
import { useState, type FormEvent } from "react";
import { changePassword, getMe } from "../api/auth.ts";
import { ApiError } from "../api/client.ts";
import { useAuth } from "../auth/AuthContext.ts";
import { checkNewPassword } from "../auth/passwords.ts";
import PasswordFields from "../components/PasswordFields.tsx";
import { buttonClass, errorClass, inputClass } from "../components/ui.ts";

/** Shown after an administrator created the account or reset its password. */
export default function ForcePasswordPage() {
  const { t } = useTranslation(["auth", "common"]);
  const { setUser, logout } = useAuth();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = checkNewPassword(password, confirmation);
    setError(problem);
    if (problem) return;
    try {
      await changePassword(current, password);
      setUser(await getMe());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common:errors.unexpected"));
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg px-4 text-fg">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm space-y-4 rounded-2xl bg-surface p-8 shadow-card"
        noValidate
      >
        <h1 className="text-2xl font-semibold tracking-tight">{t("force.title")}</h1>
        <p className="text-sm text-fg-muted">
          {t("force.text")}
        </p>
        <label className="block space-y-1 text-sm">
          <span>{t("force.temporary")}</span>
          <input
            className={inputClass}
            type="password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        <PasswordFields
          password={password}
          confirmation={confirmation}
          onPassword={setPassword}
          onConfirmation={setConfirmation}
          passwordLabel={t("force.new")}
          confirmationLabel={t("force.new_confirmation")}
        />
        {error && (
          <p role="alert" className={errorClass}>
            {error}
          </p>
        )}
        <button type="submit" className={`w-full ${buttonClass}`}>
          {t("force.submit")}
        </button>
        <button
          type="button"
          onClick={() => void logout()}
          className="w-full rounded-lg px-4 py-2 text-sm text-fg-muted hover:bg-surface-hover"
        >
          {t("common:actions.logout")}
        </button>
      </form>
    </main>
  );
}
