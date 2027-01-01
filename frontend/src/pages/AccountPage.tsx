import { useTranslation } from "react-i18next";
import i18n from "../i18n/index.ts";
import { formatDate } from "../i18n/format.ts";

import { KeyRound, Languages, Laptop, LogOut, Mic, MonitorSmartphone, Palette, Smartphone, UserRound } from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import {
  changePassword,
  closeSession,
  listSessions,
  updateMe,
  type SessionInfo,
} from "../api/auth.ts";
import { ApiError } from "../api/client.ts";
import { useAuth } from "../auth/AuthContext.ts";
import { MIN_PASSWORD_LENGTH } from "../auth/passwords.ts";
import Avatar from "../components/ui/Avatar.tsx";
import Badge from "../components/ui/Badge.tsx";
import Button from "../components/ui/Button.tsx";
import ConfirmDialog, { type Question } from "../components/ui/ConfirmDialog.tsx";
import { cn } from "../components/ui/cn.ts";
import TextField from "../components/ui/TextField.tsx";
import { errorClass, successClass } from "../components/ui.ts";
import AppearanceSection from "./AppearanceSection.tsx";
import DictationSection from "./DictationSection.tsx";
import LanguageSection from "./LanguageSection.tsx";
import { readableAgent } from "./userAgent.ts";

function messageOf(err: unknown): string {
  return err instanceof ApiError ? err.message : i18n.t("common:errors.unexpected");
}

function shortDate(iso: string): string {
  return formatDate(iso);
}

type Feedback = { kind: "error" | "success"; text: string } | null;

function FeedbackMessage({ feedback }: { feedback: Feedback }) {
  if (!feedback) return null;
  return (
    <p
      role={feedback.kind === "error" ? "alert" : "status"}
      className={feedback.kind === "error" ? errorClass : successClass}
    >
      {feedback.text}
    </p>
  );
}

/** One card of the page: icon, title and one line of help, then its content. */
function AccountCard({
  titleId,
  title,
  description,
  icon,
  action,
  children,
}: {
  titleId: string;
  title: string;
  description?: ReactNode;
  icon: ReactNode;
  /** Shown at the right of the header (e.g. « Fermer toutes les autres sessions »). */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={titleId} className="rounded-xl bg-surface ring-1 ring-border">
      <div className="flex flex-wrap items-start gap-3 p-4 sm:p-5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-strong [&_svg]:size-[18px]">
          {icon}
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <h2 id={titleId} className="font-semibold">
            {title}
          </h2>
          {description && <p className="text-sm text-fg-muted">{description}</p>}
        </div>
        {action}
      </div>
      <div className="px-4 pb-5 sm:px-5">{children}</div>
    </section>
  );
}

/** The buttons at the bottom of a form, under a thin line. */
function FormFooter({ children }: { children: ReactNode }) {
  return <div className="-mx-4 mt-5 flex justify-end border-t border-border px-4 pt-4 sm:-mx-5 sm:px-5">{children}</div>;
}

function ProfileSection() {
  const { t } = useTranslation(["account", "common"]);
  const { user, setUser } = useAuth();
  const [displayName, setDisplayName] = useState(user?.display_name ?? "");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      setUser(await updateMe(displayName));
      setFeedback({ kind: "success", text: t("profile.saved") });
    } catch (err) {
      setFeedback({ kind: "error", text: messageOf(err) });
    } finally {
      setSaving(false);
    }
  }

  const name = user?.display_name || user?.username || "";
  return (
    <AccountCard titleId="profile-title" title={t("profile.title")} icon={<UserRound aria-hidden />}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-center gap-3 rounded-lg bg-surface-muted p-3">
          <Avatar name={name} size={44} />
          <div className="min-w-0">
            <p className="truncate font-medium">{name}</p>
            <p className="truncate text-sm text-fg-muted">{t("profile.username", { username: user?.username ?? "" })}</p>
          </div>
        </div>
        <TextField
          label={t("common:account.display_name")}
          hint={t("profile.name_hint")}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <FeedbackMessage feedback={feedback} />
        <FormFooter>
          <Button type="submit" loading={saving}>
            {t("profile.save")}
          </Button>
        </FormFooter>
      </form>
    </AccountCard>
  );
}

function PasswordSection({ onChanged }: { onChanged: () => void }) {
  const { t } = useTranslation(["account", "common"]);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedback(null);
    if (next.length < MIN_PASSWORD_LENGTH) {
      setFeedback({
        kind: "error",
        text: t("common:password.too_short", { min: MIN_PASSWORD_LENGTH }),
      });
      return;
    }
    if (next !== confirmation) {
      setFeedback({ kind: "error", text: t("common:password.different") });
      return;
    }
    setSaving(true);
    try {
      await changePassword(current, next);
      setCurrent("");
      setNext("");
      setConfirmation("");
      setFeedback({
        kind: "success",
        text: t("password.changed"),
      });
      onChanged();
    } catch (err) {
      setFeedback({ kind: "error", text: messageOf(err) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <AccountCard
      titleId="password-title"
      title={t("password.title")}
      description={t("password.description", { min: MIN_PASSWORD_LENGTH })}
      icon={<KeyRound aria-hidden />}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <TextField
          label={t("password.current")}
          type="password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          autoComplete="current-password"
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t("password.new")}
            type="password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            autoComplete="new-password"
          />
          <TextField
            label={t("password.new_confirmation")}
            type="password"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            autoComplete="new-password"
          />
        </div>
        <FeedbackMessage feedback={feedback} />
        <FormFooter>
          <Button type="submit" loading={saving}>
            {t("password.submit")}
          </Button>
        </FormFooter>
      </form>
    </AccountCard>
  );
}

function SessionRow({ session, onClose }: { session: SessionInfo; onClose: (session: SessionInfo) => void }) {
  const { t } = useTranslation(["account", "common"]);
  const agent = readableAgent(session.user_agent);
  const Icon = agent.mobile ? Smartphone : Laptop;
  return (
    <li className="flex items-center gap-3 px-3 py-3 sm:px-4">
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full",
          session.current ? "bg-accent-soft text-accent-strong" : "bg-surface-muted text-fg-muted",
        )}
      >
        <Icon size={18} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate text-sm font-medium" title={session.user_agent ?? undefined}>
            {agent.label}
          </p>
          {session.current && <Badge tone="accent">{t("sessions.current")}</Badge>}
        </div>
        <p className="text-xs text-fg-muted">
          {t("sessions.last_seen", {
            address: session.ip ?? t("sessions.unknown_address"),
            date: shortDate(session.last_seen_at),
          })}
        </p>
      </div>
      {!session.current && (
        <Button size="sm" variant="ghost" className="text-danger" onClick={() => onClose(session)}>
          {t("sessions.close")}
        </Button>
      )}
    </li>
  );
}

function SessionsSection({
  sessions,
  onClose,
  onCloseOthers,
  closingOthers,
}: {
  sessions: SessionInfo[] | null;
  onClose: (session: SessionInfo) => void;
  onCloseOthers: () => void;
  closingOthers: boolean;
}) {
  const { t } = useTranslation(["account", "common"]);
  // The current session first, then the most recently active.
  const sorted = sessions
    ? [...sessions].sort(
        (a, b) => Number(b.current) - Number(a.current) || b.last_seen_at.localeCompare(a.last_seen_at),
      )
    : null;
  const others = sessions?.filter((s) => !s.current).length ?? 0;
  return (
    <AccountCard
      titleId="sessions-title"
      title={t("sessions.title")}
      description={t("sessions.description")}
      icon={<MonitorSmartphone aria-hidden />}
      action={
        others > 0 && (
          <Button
            size="sm"
            variant="secondary"
            icon={<LogOut size={16} aria-hidden />}
            loading={closingOthers}
            onClick={onCloseOthers}
          >
            {t("sessions.close_others")}
          </Button>
        )
      }
    >
      {sorted === null ? (
        <p className="text-sm text-fg-muted">{t("common:loading")}</p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-lg ring-1 ring-border">
          {sorted.map((s) => (
            <SessionRow key={s.id} session={s} onClose={onClose} />
          ))}
        </ul>
      )}
    </AccountCard>
  );
}

export default function AccountPage() {
  const { t } = useTranslation(["account", "common"]);
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closingOthers, setClosingOthers] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);

  const refresh = useCallback(() => {
    listSessions()
      .then(setSessions)
      .catch((err: unknown) => setError(messageOf(err)));
  }, []);

  useEffect(refresh, [refresh]);

  async function handleClose(id: number) {
    setError(null);
    try {
      await closeSession(id);
      refresh();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  /** No dedicated route: each other session is closed in turn (same API as « Fermer »). */
  async function handleCloseOthers() {
    setError(null);
    setClosingOthers(true);
    try {
      for (const session of sessions ?? []) {
        if (!session.current) await closeSession(session.id);
      }
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setClosingOthers(false);
      refresh();
    }
  }

  return (
    <div className="max-w-3xl space-y-6 pt-4 xl:pt-8">
      <div className="space-y-1">
        <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-fg-muted">{t("subtitle")}</p>
      </div>
      <ProfileSection />
      <AccountCard
        titleId="appearance-title"
        title={t("appearance.title")}
        description={t("appearance.description")}
        icon={<Palette aria-hidden />}
      >
        <AppearanceSection />
      </AccountCard>
      <AccountCard
        titleId="language-title"
        title={t("language.title")}
        description={t("language.description")}
        icon={<Languages aria-hidden />}
      >
        <LanguageSection />
      </AccountCard>
      <AccountCard
        titleId="dictation-title"
        title={t("dictation.title")}
        description={t("dictation.description")}
        icon={<Mic aria-hidden />}
      >
        <DictationSection />
      </AccountCard>
      <PasswordSection onChanged={refresh} />
      {error && (
        <p role="alert" className={errorClass}>
          {error}
        </p>
      )}
      <SessionsSection
        sessions={sessions}
        onClose={(session) =>
          setQuestion({
            title: t("sessions.confirm.one_title"),
            text: t("sessions.confirm.one_text", { device: readableAgent(session.user_agent).label }),
            yes: t("sessions.confirm.one_yes"),
            action: () => handleClose(session.id),
          })
        }
        onCloseOthers={() =>
          setQuestion({
            title: t("sessions.confirm.others_title"),
            text: t("sessions.confirm.others_text"),
            yes: t("sessions.confirm.others_yes"),
            action: handleCloseOthers,
          })
        }
        closingOthers={closingOthers}
      />
      <ConfirmDialog question={question} onClose={() => setQuestion(null)} />
    </div>
  );
}
