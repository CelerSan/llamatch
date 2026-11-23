import { useState, type FormEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { ApiError } from "../api/client.ts";
import { runSetup, type UserPublic } from "../api/setup.ts";
import { buttonClass, errorClass, inputClass } from "../components/ui.ts";

import { MIN_PASSWORD_LENGTH } from "../auth/passwords.ts";

interface Props {
  /** Called once the administrator account has been created (and logged in). */
  onDone: (user: UserPublic) => void;
}

export default function SetupPage({ onDone }: Props) {
  const { t } = useTranslation(["auth", "common"]);
  const [setupCode, setSetupCode] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!setupCode.trim()) {
      setError(t("setup.code_missing"));
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(t("common:password.too_short", { min: MIN_PASSWORD_LENGTH }));
      return;
    }
    if (password !== confirmation) {
      setError(t("common:password.different"));
      return;
    }
    setSubmitting(true);
    try {
      onDone(
        await runSetup({
          username,
          display_name: displayName,
          password,
          setup_code: setupCode.trim(),
        }),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common:errors.unexpected"));
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg px-4 text-fg">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm space-y-4 rounded-2xl bg-surface p-8 shadow-card"
        noValidate
      >
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{t("setup.title")}</h1>
          <p className="text-sm text-fg-muted">
            {t("setup.welcome")}
          </p>
        </div>

        <div className="space-y-1 text-sm">
          <label className="block space-y-1">
            <span>{t("setup.code")}</span>
            <input
              className={inputClass}
              value={setupCode}
              onChange={(e) => setSetupCode(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              aria-describedby="setup-code-hint"
              required
            />
          </label>
          <p id="setup-code-hint" className="text-xs text-fg-muted">
            <Trans t={t} i18nKey="setup.code_hint" components={{ code: <code /> }} />
          </p>
        </div>

        <label className="block space-y-1 text-sm">
          <span>{t("common:account.username")}</span>
          <input
            className={inputClass}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
          />
        </label>

        <label className="block space-y-1 text-sm">
          <span>{t("common:account.display_name")}</span>
          <input
            className={inputClass}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            autoComplete="name"
            required
          />
        </label>

        <div className="space-y-1 text-sm">
          <label className="block space-y-1">
            <span>{t("common:password.label")}</span>
            <input
              className={inputClass}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              aria-describedby="password-hint"
              required
            />
          </label>
          <p id="password-hint" className="text-xs text-fg-muted">
            {t("common:password.hint", { min: MIN_PASSWORD_LENGTH })}
          </p>
        </div>

        <label className="block space-y-1 text-sm">
          <span>{t("common:password.confirmation")}</span>
          <input
            className={inputClass}
            type="password"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            autoComplete="new-password"
            required
          />
        </label>

        {error && (
          <p role="alert" className={errorClass}>
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className={`w-full ${buttonClass}`}
        >
          {submitting ? t("setup.submitting") : t("setup.submit")}
        </button>
      </form>
    </main>
  );
}
