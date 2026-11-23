import i18n from "../../i18n/index.ts";
import { formatDate } from "../../i18n/format.ts";

import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { getAuditLog, type AuditEntry } from "../../api/admin.ts";

// Phrases: admin:audit.actions.<action, "." written "_"> (an unknown action is shown as is).

function describe(entry: AuditEntry): string {
  const actor = entry.actor_username ?? i18n.t("admin:audit.deleted_account");
  const action = i18n.t(`admin:audit.actions.${entry.action.replaceAll(".", "_")}`, {
    defaultValue: entry.action,
  });
  const provider =
    entry.details && typeof entry.details.provider === "string" ? entry.details.provider : null;
  const model =
    entry.details && typeof entry.details.model === "string" ? entry.details.model : null;
  const name = entry.target_username ?? (model && provider ? `${model} (${provider})` : provider);
  const target = name ? ` ${name}` : "";
  const details =
    entry.details && "to" in entry.details ? ` → ${String(entry.details.to)}` : "";
  return i18n.t("admin:audit.line", { actor, action, target, details });
}

export default function AuditPage() {
  const { t } = useTranslation(["admin", "common"]);
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);

  useEffect(() => {
    getAuditLog()
      .then(setEntries)
      .catch(() => setEntries([]));
  }, []);

  if (entries === null) return <p className="text-fg-muted">{t("common:loading")}</p>;
  if (entries.length === 0) return <p className="text-fg-muted">{t("audit.none")}</p>;
  return (
    <ul className="divide-y divide-border rounded-xl bg-surface text-sm ring-1 ring-border">
      {entries.map((e) => (
        <li key={e.id} className="flex justify-between gap-4 px-4 py-3">
          <span>{describe(e)}</span>
          <time className="shrink-0 text-fg-muted" dateTime={e.created_at}>
            {formatDate(e.created_at)}
          </time>
        </li>
      ))}
    </ul>
  );
}
