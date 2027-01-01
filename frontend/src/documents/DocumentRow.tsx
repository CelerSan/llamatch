import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileText, Globe, RefreshCw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { documentsKey, refreshPage, retryIndexing, type WorkspaceDocument } from "../api/documents.ts";
import { fileTypeLabel, formatSize } from "../chat/fileLabels.ts";
import Badge from "../components/ui/Badge.tsx";
import IconButton from "../components/ui/IconButton.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import { formatNumber } from "../i18n/format.ts";

export default function DocumentRow({
  document,
  workspaceId,
  notIndexed = false,
  onOpen,
  onDelete,
}: {
  document: WorkspaceDocument;
  workspaceId: string;
  /** The workspace has no embedding model. */
  notIndexed?: boolean;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation("documents");
  const queryClient = useQueryClient();
  const notify = useToast();
  const { name, url, status } = document;
  const refresh = useMutation({
    mutationFn: () => (url ? refreshPage(document.id) : retryIndexing(document.id)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: documentsKey(workspaceId) }),
    onError: (error: Error) => notify({ title: error.message, tone: "error" }),
  });
  // Its text was read: only the indexing failed, and can be tried again.
  const retry = status === "error" && !url && document.chars > 0;
  const waiting =
    document.passages > 0
      ? t("indexing", { done: document.indexed, total: document.passages })
      : t("waiting");
  const details = [
    url ? null : fileTypeLabel(document.mime_type, name),
    document.size > 0 && formatSize(document.size),
    document.chars > 0 && t("characters", { formatted: formatNumber(document.chars) }),
    document.passages > 0 &&
      status === "done" &&
      t("passages", { count: document.passages, formatted: formatNumber(document.passages) }),
  ].filter(Boolean);
  return (
    <li className="flex items-center gap-3 p-3 sm:p-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-surface-muted text-fg-muted">
        {url ? <Globe size={18} aria-hidden /> : <FileText size={18} aria-hidden />}
      </span>
      <div className="min-w-0 flex-1">
        {document.chars > 0 ? (
          <button
            type="button"
            onClick={onOpen}
            aria-label={t("open_named", { name })}
            className="block max-w-full truncate rounded text-left font-medium hover:underline"
          >
            {name}
          </button>
        ) : (
          <span className="block truncate font-medium">{name}</span>
        )}
        {(url ?? document.path) && (
          <p className="truncate text-xs text-fg-muted">{url ?? document.path}</p>
        )}
        {status === "error" ? (
          <p className="text-sm text-danger">{document.error}</p>
        ) : (
          <p className="text-xs text-fg-muted">{details.join(" · ")}</p>
        )}
        {status === "done" && document.error && (
          <p className="text-xs text-warning">{t("refresh_failed", { error: document.error })}</p>
        )}
      </div>
      {status === "pending" && (
        <Badge icon={<Spinner size={12} label={null} />}>{waiting}</Badge>
      )}
      {status === "done" &&
        // Read, but never found by a search: not « Traité ».
        (notIndexed || document.passages === 0 ? (
          <Badge tone="warning">{t("not_indexed")}</Badge>
        ) : (
          <Badge tone="success">{t("ready")}</Badge>
        ))}
      {status === "error" && <Badge tone="danger">{t("failed")}</Badge>}
      <div className="flex shrink-0">
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={t("open_page")}
            title={t("open_page")}
            className="hidden size-8 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg sm:inline-flex"
          >
            <ExternalLink size={16} aria-hidden />
          </a>
        )}
        {(url || retry) && (
          <IconButton
            label={t(retry ? "retry_named" : "refresh_named", { name })}
            icon={<RefreshCw size={16} aria-hidden />}
            size="sm"
            disabled={status === "pending" || refresh.isPending}
            onClick={() => refresh.mutate()}
          />
        )}
        <IconButton
          label={t("delete_named", { name })}
          icon={<Trash2 size={16} aria-hidden />}
          size="sm"
          onClick={onDelete}
        />
      </div>
    </li>
  );
}
