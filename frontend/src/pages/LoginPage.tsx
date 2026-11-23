import { useTranslation } from "react-i18next";
import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate, type Location } from "react-router";
import { getRegistrationMode, login, type RegistrationMode } from "../api/auth.ts";
import { ApiError } from "../api/client.ts";
import { useAuth } from "../auth/AuthContext.ts";
import ServerStatus from "../components/ServerStatus.tsx";
import { buttonClass, errorClass, inputClass } from "../components/ui.ts";

function targetOf(location: Location): string {
  const from = (location.state as { from?: Location } | null)?.from;
  if (!from || from.pathname === "/login") return "/";
  return `${from.pathname}${from.search}${from.hash}`;
}

export default function LoginPage() {
  const { t } = useTranslation(["auth", "common"]);
  const { user, setUser } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [registration, setRegistration] = useState<RegistrationMode>("closed");

  useEffect(() => {
    getRegistrationMode()
      .then((r) => setRegistration(r.mode))
      .catch(() => setRegistration("closed"));
  }, []);

  if (user) return <Navigate to={targetOf(location)} replace />;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const me = await login(username, password);
      setUser(me);
      navigate(targetOf(location), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common:errors.unexpected"));
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-bg px-4 text-fg">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm space-y-4 rounded-2xl bg-surface p-8 shadow-card"
        noValidate
      >
        <h1 className="text-2xl font-semibold tracking-tight">{t("login.title")}</h1>
        <label className="block space-y-1 text-sm">
          <span>{t("common:account.username")}</span>
          <input
            className={inputClass}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoFocus
            required
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span>{t("common:password.label")}</span>
          <input
            className={inputClass}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        {error && (
          <p role="alert" className={errorClass}>
            {error}
          </p>
        )}
        <button type="submit" disabled={submitting} className={`w-full ${buttonClass}`}>
          {submitting ? t("login.submitting") : t("login.submit")}
        </button>
        {registration !== "closed" && (
          <p className="text-center text-sm">
            <Link to="/register" className="text-fg-muted underline">
              {t("login.create_account")}
            </Link>
          </p>
        )}
      </form>
      <ServerStatus />
    </main>
  );
}
