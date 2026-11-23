import i18n from "../../i18n/index.ts";

import { Trans, useTranslation } from "react-i18next";
import { useCallback, useEffect, useState, type FormEvent } from "react";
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
import { buttonClass, errorClass, inputClass } from "../../components/ui.ts";

// Names: admin:users.roles.<role>.
const ROLES: Role[] = ["admin", "user", "pending"];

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

function UserRow({
  user,
  isMe,
  onChanged,
  onError,
  onTemporaryPassword,
}: {
  user: AdminUser;
  isMe: boolean;
  onChanged: () => void;
  onError: (message: string) => void;
  onTemporaryPassword: (username: string, password: string) => void;
}) {
  const { t } = useTranslation(["admin", "common"]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      onChanged();
    } catch (err) {
      onError(messageOf(err));
      onChanged();
    }
  }

  const smallButton = "rounded-lg px-2 py-1 text-sm hover:bg-surface-hover";

  return (
    <tr className="align-top" data-testid={`user-${user.username}`}>
      <td className="px-3 py-3">
        <p className="font-medium">{user.display_name}</p>
        <p className="text-sm text-fg-muted">@{user.username}</p>
      </td>
      <td className="px-3 py-3">
        <label className="sr-only" htmlFor={`role-${user.id}`}>
          {t("users.role_of", { username: user.username })}
        </label>
        <select
          id={`role-${user.id}`}
          className="rounded-lg border border-border-strong bg-surface px-2 py-1 text-sm"
          value={user.role}
          onChange={(e) => void run(() => updateUser(user.id, { role: e.target.value as Role }))}
        >
          {ROLES.map((role) => (
            <option key={role} value={role}>
              {t(`users.roles.${role}`)}
            </option>
          ))}
        </select>
      </td>
      <td className="px-3 py-3 text-sm">
        {user.is_active ? t("users.active") : <span className="text-danger">{t("users.inactive")}</span>}
        {user.must_change_password && (
          <p className="text-fg-muted">{t("users.temporary_password")}</p>
        )}
      </td>
      <td className="px-3 py-3">
        <div className="flex flex-wrap gap-1">
          {user.role === "pending" && (
            <button
              type="button"
              className={`${smallButton} font-medium text-success`}
              onClick={() => void run(() => updateUser(user.id, { role: "user" }))}
            >
              {t("users.approve")}
            </button>
          )}
          <button
            type="button"
            className={smallButton}
            onClick={() => void run(() => updateUser(user.id, { is_active: !user.is_active }))}
          >
            {user.is_active ? t("users.deactivate") : t("users.reactivate")}
          </button>
          <button
            type="button"
            className={smallButton}
            onClick={() =>
              void run(async () => {
                const { temporary_password } = await resetUserPassword(user.id);
                onTemporaryPassword(user.username, temporary_password);
              })
            }
          >
            {t("users.reset_password")}
          </button>
          {!isMe &&
            (confirmDelete ? (
              <span className="flex items-center gap-1 text-sm">
                {t("users.delete_confirm", { username: user.username })}
                <button
                  type="button"
                  className={`${smallButton} font-medium text-danger`}
                  onClick={() => void run(() => deleteUser(user.id))}
                >
                  {t("users.delete_yes")}
                </button>
                <button type="button" className={smallButton} onClick={() => setConfirmDelete(false)}>
                  {t("common:actions.cancel")}
                </button>
              </span>
            ) : (
              <button
                type="button"
                className={`${smallButton} text-danger`}
                onClick={() => setConfirmDelete(true)}
              >
                {t("common:actions.delete")}
              </button>
            ))}
        </div>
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

  return (
    <div className="space-y-6">
      <CreateUserForm
        onCreated={(user, password) => {
          setTemporary({ username: user.username, password });
          refresh();
        }}
      />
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
              {users.map((u) => (
                <UserRow
                  key={u.id}
                  user={u}
                  isMe={u.id === me?.id}
                  onChanged={refresh}
                  onError={(message) => setError(message)}
                  onTemporaryPassword={(username, password) => {
                    setError(null);
                    setTemporary({ username, password });
                  }}
                />
              ))}
            </tbody>
          </table>
          {users.length === 0 && <p className="p-4 text-fg-muted">{t("users.none")}</p>}
        </div>
      )}
    </div>
  );
}
