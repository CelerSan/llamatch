import i18n from "../../i18n/index.ts";

import { Trans, useTranslation } from "react-i18next";
import { Ellipsis } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  createUser,
  deleteUser,
  listUsers,
  resetUserPassword,
  updateUser,
  type AdminUser,
  type Role,
} from "../../api/admin.ts";
import { ApiError } from "../../api/client.ts";
import { useAuth } from "../../auth/AuthContext.ts";
import ConfirmDialog, { type Question } from "../../components/ui/ConfirmDialog.tsx";
import DropdownMenu from "../../components/ui/DropdownMenu.tsx";
import IconButton from "../../components/ui/IconButton.tsx";
import { MOBILE, useMediaQuery } from "../../layout/useMediaQuery.ts";
import { buttonClass, errorClass, inputClass } from "../../components/ui.ts";

// Names: admin:users.roles.<role>.
const ROLES: Role[] = ["admin", "user", "pending"];

/** What is asked about before it is done. Texts: admin:users.confirm.<name>_{title,text,yes}. */
type Sensitive = "make_admin" | "demote" | "suspend" | "deactivate" | "reset" | "delete";

/** The question a new role deserves; none to let a waiting account in as a user. */
function roleQuestion(from: Role, to: Role): Sensitive | null {
  if (to === "admin") return "make_admin";
  if (to === "pending") return "suspend";
  return from === "admin" ? "demote" : null;
}

function messageOf(err: unknown): string {
  return err instanceof ApiError ? err.message : i18n.t("common:errors.unexpected");
}

/** One-time display of a temporary password. */
function TemporaryPassword({
  username,
  password,
  onClose,
}: {
  username: string;
  password: string;
  onClose: () => void;
}) {
  const { t } = useTranslation(["admin", "common"]);
  return (
    <div role="status" className="space-y-2 rounded-xl bg-warning-soft p-4 text-sm ring-1 ring-border">
      <p>
        <Trans t={t} i18nKey="users.temporary_intro" values={{ username }} components={{ strong: <strong /> }} />
      </p>
      <p className="flex items-center gap-3">
        <code className="rounded bg-surface px-3 py-1 text-base tracking-wider" data-testid="temporary-password">
          {password}
        </code>
        <button
          type="button"
          className="text-fg underline"
          onClick={() => void navigator.clipboard?.writeText(password)}
        >
          {t("common:actions.copy")}
        </button>
      </p>
      <p className="text-fg-muted">
        {t("users.temporary_next")}
      </p>
      <button type="button" onClick={onClose} className="text-fg underline">
        {t("users.temporary_done")}
      </button>
    </div>
  );
}

function CreateUserForm({ onCreated }: { onCreated: (user: AdminUser, password: string) => void }) {
  const { t } = useTranslation(["admin", "common"]);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    try {
      const created = await createUser({ username, display_name: displayName, role });
      setUsername("");
      setDisplayName("");
      setRole("user");
      onCreated(created.user, created.temporary_password);
    } catch (err) {
      setError(messageOf(err));
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      aria-labelledby="create-user-title"
      className="space-y-3 rounded-xl bg-surface p-4 ring-1 ring-border"
    >
      <h2 id="create-user-title" className="font-semibold">
        {t("users.create_title")}
      </h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block space-y-1 text-sm">
          <span>{t("common:account.username")}</span>
          <input className={inputClass} value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="block space-y-1 text-sm">
          <span>{t("common:account.display_name")}</span>
          <input
            className={inputClass}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span>{t("users.role")}</span>
          <select className={inputClass} value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="user">{t("users.roles.user")}</option>
            <option value="admin">{t("users.roles.admin")}</option>
          </select>
        </label>
      </div>
      {error && (
        <p role="alert" className={errorClass}>
          {error}
        </p>
      )}
      <button type="submit" className={buttonClass}>
        {t("users.create_submit")}
      </button>
    </form>
  );
}

/** One account: a line of the table, or a card on a phone (`card`) whose actions are in a menu. */
function UserRow({
  user,
  card,
  isMe,
  onChanged,
  onError,
  onTemporaryPassword,
}: {
  user: AdminUser;
  card: boolean;
  isMe: boolean;
  onChanged: () => void;
  onError: (message: string) => void;
  onTemporaryPassword: (username: string, password: string) => void;
}) {
  const { t } = useTranslation(["admin", "common"]);
  const [question, setQuestion] = useState<Question | null>(null);

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      onChanged();
    } catch (err) {
      onError(messageOf(err));
      onChanged();
    }
  }

  function ask(name: Sensitive, action: () => Promise<unknown>) {
    const names = { username: user.username };
    setQuestion({
      title: t(`users.confirm.${name}_title`, names),
      text: t(`users.confirm.${name}_text`, names),
      yes: t(`users.confirm.${name}_yes`),
      danger: name === "delete" || name === "deactivate",
      action: () => run(action),
    });
  }

  function changeRole(role: Role) {
    const action = () => updateUser(user.id, { role });
    const name = roleQuestion(user.role, role);
    if (name) ask(name, action);
    else void run(action);
  }

  const smallButton = "rounded-lg px-2 py-1 text-sm hover:bg-surface-hover";

  const actions: { label: string; danger?: boolean; onSelect: () => void }[] = [
    {
      label: user.is_active ? t("users.deactivate") : t("users.reactivate"),
      onSelect: () =>
        user.is_active
          ? ask("deactivate", () => updateUser(user.id, { is_active: false }))
          : void run(() => updateUser(user.id, { is_active: true })),
    },
    {
      label: t("users.reset_password"),
      onSelect: () =>
        ask("reset", async () => {
          const { temporary_password } = await resetUserPassword(user.id);
          onTemporaryPassword(user.username, temporary_password);
        }),
    },
    ...(isMe
      ? []
      : [{ label: t("common:actions.delete"), danger: true, onSelect: () => ask("delete", () => deleteUser(user.id)) }]),
  ];

  const who = (
    <>
      <p className="font-medium wrap-anywhere">{user.display_name}</p>
      <p className="text-sm text-fg-muted wrap-anywhere">@{user.username}</p>
    </>
  );
  const roleChoice = (
    <>
      <label className="sr-only" htmlFor={`role-${user.id}`}>
        {t("users.role_of", { username: user.username })}
      </label>
      <select
        id={`role-${user.id}`}
        className="rounded-lg border border-border-strong bg-surface px-2 py-1 text-sm max-md:h-11"
        value={user.role}
        onChange={(e) => changeRole(e.target.value as Role)}
      >
        {ROLES.map((role) => (
          <option key={role} value={role}>
            {t(`users.roles.${role}`)}
          </option>
        ))}
      </select>
    </>
  );
  const state = (
    <>
      {user.is_active ? t("users.active") : <span className="text-danger">{t("users.inactive")}</span>}
      {user.must_change_password && <p className="text-fg-muted">{t("users.temporary_password")}</p>}
    </>
  );
  const approve = user.role === "pending" && (
    <button
      type="button"
      className={`${smallButton} font-medium text-success max-md:h-11`}
      onClick={() => void run(() => updateUser(user.id, { role: "user" }))}
    >
      {t("users.approve")}
    </button>
  );
  const confirmation = <ConfirmDialog question={question} onClose={() => setQuestion(null)} />;

  if (card)
    return (
      <li className="space-y-2 p-4" data-testid={`user-${user.username}`}>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">{who}</div>
          <DropdownMenu
            align="end"
            label={t("users.actions_of", { username: user.username })}
            items={actions}
            trigger={
              <IconButton
                label={t("users.actions_of", { username: user.username })}
                icon={<Ellipsis size={18} aria-hidden />}
                className="-mt-2 -mr-2"
              />
            }
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {roleChoice}
          <div className="text-sm">{state}</div>
          {approve}
        </div>
        {confirmation}
      </li>
    );

  return (
    <tr className="align-top" data-testid={`user-${user.username}`}>
      <td className="px-3 py-3">{who}</td>
      <td className="px-3 py-3">{roleChoice}</td>
      <td className="px-3 py-3 text-sm">{state}</td>
      <td className="px-3 py-3">
        <div className="flex flex-wrap gap-1">
          {approve}
          {actions.map(({ label, danger, onSelect }) => (
            <button
              key={label}
              type="button"
              className={danger ? `${smallButton} text-danger` : smallButton}
              onClick={onSelect}
            >
              {label}
            </button>
          ))}
        </div>
        {confirmation}
      </td>
    </tr>
  );
}

export default function UsersPage() {
  const { t } = useTranslation(["admin", "common"]);
  const { user: me } = useAuth();
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [temporary, setTemporary] = useState<{ username: string; password: string } | null>(
    null,
  );

  const refresh = useCallback(() => {
    listUsers(query)
      .then(setUsers)
      .catch((err: unknown) => setError(messageOf(err)));
  }, [query]);

  useEffect(refresh, [refresh]);

  const phone = useMediaQuery(MOBILE);
  // The account acted on may be far below: a password shown only once must not be missed.
  const messagesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (temporary || error) messagesRef.current?.scrollIntoView({ block: "nearest" });
  }, [temporary, error]);

  const rows = users?.map((u) => (
    <UserRow
      key={u.id}
      user={u}
      card={phone}
      isMe={u.id === me?.id}
      onChanged={refresh}
      onError={(message) => setError(message)}
      onTemporaryPassword={(username, password) => {
        setError(null);
        setTemporary({ username, password });
      }}
    />
  ));

  return (
    <div className="space-y-6">
      <CreateUserForm
        onCreated={(user, password) => {
          setTemporary({ username: user.username, password });
          refresh();
        }}
      />
      <div ref={messagesRef} className="space-y-6 empty:hidden">
        {temporary && (
          <TemporaryPassword
            username={temporary.username}
            password={temporary.password}
            onClose={() => setTemporary(null)}
          />
        )}
        {error && (
          <p role="alert" className={errorClass}>
            {error}
          </p>
        )}
      </div>
      <label className="block max-w-sm space-y-1 text-sm">
        <span>{t("users.search")}</span>
        <input
          type="search"
          className={inputClass}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("users.search_placeholder")}
        />
      </label>
      {users === null ? (
        <p className="text-fg-muted">{t("common:loading")}</p>
      ) : phone ? (
        <div className="rounded-xl bg-surface ring-1 ring-border">
          <ul aria-label={t("users.list")} className="divide-y divide-border">
            {rows}
          </ul>
          {users.length === 0 && <p className="p-4 text-fg-muted">{t("users.none")}</p>}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl bg-surface ring-1 ring-border">
          <table className="w-full text-left">
            <thead className="border-b border-border text-sm text-fg-muted">
              <tr>
                <th className="px-3 py-2 font-medium">{t("users.columns.account")}</th>
                <th className="px-3 py-2 font-medium">{t("users.columns.role")}</th>
                <th className="px-3 py-2 font-medium">{t("users.columns.state")}</th>
                <th className="px-3 py-2 font-medium">{t("users.columns.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows}
            </tbody>
          </table>
          {users.length === 0 && <p className="p-4 text-fg-muted">{t("users.none")}</p>}
        </div>
      )}
    </div>
  );
}
