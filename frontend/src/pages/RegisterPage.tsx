import { useTranslation } from "react-i18next";
import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { getRegistrationMode, register, type RegistrationMode } from "../api/auth.ts";
import { ApiError } from "../api/client.ts";
import { useAuth } from "../auth/AuthContext.ts";
import { checkNewPassword } from "../auth/passwords.ts";
import PasswordFields from "../components/PasswordFields.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import { buttonClass, errorClass, inputClass } from "../components/ui.ts";

export default function RegisterPage() {
  const { t } = useTranslation(["auth", "common"]);
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [mode, setMode] = useState<RegistrationMode | "unknown" | null>(null);

  useEffect(() => {
    getRegistrationMode()
      .then((r) => setMode(r.mode))
      .catch(() => setMode("unknown")); // the form is shown: the server has the last word
  }, []);

  if (user) return <Navigate to="/" replace />;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = checkNewPassword(password, confirmation);
    setError(problem);
    if (problem) return;
    setSubmitting(true);
    try {
      setUser(await register({ username, display_name: displayName, password }));
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common:errors.unexpected"));
      setSubmitting(false);
    }
  }

  if (mode === null || mode === "closed") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg px-4 text-fg">
        {mode === null ? (
          <Spinner size={32} />
        ) : (
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-surface p-8 shadow-card">
            <h1 className="text-2xl font-semibold tracking-tight">{t("register.closed")}</h1>
            <p>{t("register.closed_text")}</p>
            <p className="text-center text-sm">
              <Link to="/login" className="text-fg-muted underline">
                {t("register.have_account")}
              </Link>
            </p>
          </div>
        )}
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg px-4 text-fg">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm space-y-4 rounded-xl bg-surface p-8 shadow-card"
        noValidate
      >
        <h1 className="text-2xl font-semibold tracking-tight">{t("register.title")}</h1>
        <label className="block space-y-1 text-sm">
          <span>{t("common:account.username")}</span>
          <input
            className={inputClass}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span>{t("common:account.display_name")}</span>
          <input
            className={inputClass}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            autoComplete="name"
          />
        </label>
        <PasswordFields
          password={password}
          confirmation={confirmation}
          onPassword={setPassword}
          onConfirmation={setConfirmation}
        />
        {error && (
          <p role="alert" className={errorClass}>
            {error}
          </p>
        )}
        <button type="submit" disabled={submitting} className={`w-full ${buttonClass}`}>
          {submitting ? t("register.submitting") : t("register.submit")}
        </button>
        <p className="text-center text-sm">
          <Link to="/login" className="text-fg-muted underline">
            {t("register.have_account")}
          </Link>
        </p>
      </form>
    </main>
  );
}
