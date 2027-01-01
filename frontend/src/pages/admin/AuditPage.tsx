import i18n from "../../i18n/index.ts";
import { formatDate } from "../../i18n/format.ts";

import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { getAuditLog, type AuditEntry } from "../../api/admin.ts";
import Button from "../../components/ui/Button.tsx";

// Phrases: admin:audit.actions.<action, "." written "_"> (an unknown action is shown as is).

function describe(entry: AuditEntry): string {
  const actor = entry.actor_username ?? i18n.t("admin:audit.deleted_account");
  const action = i18n.t(`admin:audit.actions.${entry.action.replaceAll(".", "_")}`, {
    defaultValue: entry.action,
  });
  const detail = (name: string) => {
    const value = entry.details?.[name];
    return typeof value === "string" ? value : null;
  };
  const provider = detail("provider");
  const model = detail("model");
  const embeddings = entry.action.startsWith("embeddings.") ? (detail("server") ?? model) : null;
  const name =
    entry.target_username ??
    embeddings ??
    (model && provider ? `${model} (${provider})` : provider);
  const target = name ? ` ${name}` : "";
  const details =
    entry.details && "to" in entry.details ? ` → ${String(entry.details.to)}` : "";
  return i18n.t("admin:audit.line", { actor, action, target, details });
}

export default function AuditPage() {
  const { t } = useTranslation(["admin", "common"]);
  const { data: entries, error, isFetching, refetch } = useQuery({
    queryKey: ["admin", "audit"],
    queryFn: getAuditLog,
  });

  if (error && !entries) {
    return (
      <div className="space-y-3">
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {t("audit.read_failed")} {error.message}
        </p>
        <Button variant="secondary" loading={isFetching} onClick={() => void refetch()}>
          {t("common:actions.retry")}
        </Button>
      </div>
    );
  }
  if (!entries) return <p className="text-fg-muted">{t("common:loading")}</p>;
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
