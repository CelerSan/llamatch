import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Cpu, Download, Pencil, Plus, Server, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  downloadModel,
  type EmbeddingModel,
  type EmbeddingServer,
  embeddingsKey,
  getEmbeddings,
  removeModel,
  removeServer,
  stopDownload,
} from "../../api/embeddings.ts";
import { formatSize } from "../../chat/fileLabels.ts";
import Badge from "../../components/ui/Badge.tsx";
import Button from "../../components/ui/Button.tsx";
import Dialog from "../../components/ui/Dialog.tsx";
import IconButton from "../../components/ui/IconButton.tsx";
import Spinner from "../../components/ui/Spinner.tsx";
import { useToast } from "../../components/ui/toastContext.ts";
import SettingsSection from "../../workspaces/SettingsSection.tsx";
import EmbeddingServerDialog from "./EmbeddingServerDialog.tsx";

type Removal = { title: string; run: () => Promise<void> };

/** Administration > Embeddings: the models that let documents be searched by meaning. Added
 * here once, then chosen in the settings of each workspace. */
export default function EmbeddingsPage() {
  const { t } = useTranslation(["admin", "common"]);
  const queryClient = useQueryClient();
  const notify = useToast();
  const [removal, setRemoval] = useState<Removal | null>(null);
  const [edited, setEdited] = useState<EmbeddingServer | "new" | null>(null);
  const page = useQuery({
    queryKey: embeddingsKey,
    queryFn: getEmbeddings,
    // Follows a download under way.
    refetchInterval: (query) =>
      query.state.data?.models.some((m) => m.downloading) ? 1000 : false,
  });
  const action = useMutation({
    mutationFn: (run: () => Promise<void>) => run(),
    onError: (error: Error) => notify({ title: error.message, tone: "error" }),
    onSettled: () => {
      setRemoval(null);
      return queryClient.invalidateQueries({ queryKey: embeddingsKey });
    },
  });

  if (page.isError) {
    return (
      <p role="alert" className="text-danger">
        {page.error.message}
      </p>
    );
  }
  if (!page.data) return <Spinner size={24} />;
  const { can_run, models, servers } = page.data;
  const busy = models.some((m) => m.downloading);

  return (
    <div className="max-w-3xl space-y-6">
      <SettingsSection
        titleId="embedding-models"
        title={t("embeddings.models")}
        description={t("embeddings.models_text")}
        icon={<Cpu aria-hidden />}
      >
        {!can_run && (
          <p className="mb-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
            {t("embeddings.cannot_run")}
          </p>
        )}
        <ul aria-label={t("embeddings.models")} className="divide-y divide-border">
          {models.map((model) => (
            <ModelRow
              key={model.name}
              model={model}
              canDownload={can_run && !busy && !action.isPending}
              onDownload={() => action.mutate(() => downloadModel(model.name))}
              onStop={() => action.mutate(() => stopDownload(model.name))}
              onRemove={() =>
                setRemoval({
                  title: t("embeddings.remove_title", { name: model.name }),
                  run: () => removeModel(model.name),
                })
              }
            />
          ))}
        </ul>
      </SettingsSection>

      <SettingsSection
        titleId="embedding-servers"
        title={t("embeddings.servers")}
        description={t("embeddings.servers_text")}
        icon={<Server aria-hidden />}
      >
        {servers.length > 0 && (
          <ul aria-label={t("embeddings.servers")} className="mb-4 divide-y divide-border">
            {servers.map((server) => (
              <li key={server.id} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-fg">{server.name}</p>
                  <p className="truncate text-xs text-fg-muted">
                    {server.model} · {server.base_url}
                    {server.api_key_last4 && ` · ••••${server.api_key_last4}`}
                  </p>
                  <Used count={server.workspaces} />
                </div>
                <IconButton
                  label={t("embeddings.edit_named", { name: server.name })}
                  icon={<Pencil size={16} aria-hidden />}
                  onClick={() => setEdited(server)}
                />
                <IconButton
                  label={t("embeddings.remove_named", { name: server.name })}
                  icon={<Trash2 size={16} aria-hidden />}
                  disabled={server.workspaces > 0}
                  onClick={() =>
                    setRemoval({
                      title: t("embeddings.remove_title", { name: server.name }),
                      run: () => removeServer(server.id),
                    })
                  }
                />
              </li>
            ))}
          </ul>
        )}
        <Button
          variant="secondary"
          icon={<Plus size={16} aria-hidden />}
          onClick={() => setEdited("new")}
        >
          {t("embeddings.add_server")}
        </Button>
      </SettingsSection>

      {edited && (
        <EmbeddingServerDialog
          server={edited === "new" ? null : edited}
          onClose={() => setEdited(null)}
        />
      )}
      <Dialog
        title={removal?.title ?? ""}
        open={removal !== null}
        onOpenChange={(open) => !open && setRemoval(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoval(null)}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              variant="danger"
              loading={action.isPending}
              onClick={() => removal && action.mutate(removal.run)}
            >
              {t("common:actions.delete")}
            </Button>
          </>
        }
      />
    </div>
  );
}

function Used({ count }: { count: number }) {
  const { t } = useTranslation("admin");
  if (!count) return null;
  return <p className="text-xs text-fg-muted">{t("embeddings.used", { count })}</p>;
}

function ModelRow({
  model,
  canDownload,
  onDownload,
  onStop,
  onRemove,
}: {
  model: EmbeddingModel;
  canDownload: boolean;
  onDownload: () => void;
  onStop: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation(["admin", "common"]);
  const percent = Math.floor(model.progress * 100);
  const facts = [
    model.languages && t(`embeddings.languages_${model.languages}`),
    model.size && formatSize(model.size),
    model.license,
  ].filter(Boolean);
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
          {model.page ? (
            <a
              href={model.page}
              target="_blank"
              rel="noreferrer noopener"
              className="break-all underline-offset-2 hover:underline"
            >
              {model.name}
            </a>
          ) : (
            <span className="break-all">{model.name}</span>
          )}
          {model.included && <Badge tone="accent">{t("embeddings.included")}</Badge>}
          {model.installed && !model.included && (
            <Badge tone="success">{t("embeddings.installed")}</Badge>
          )}
        </p>
        <p className="text-xs text-fg-muted">
          {[model.page && t(`embeddings.about.${model.name.replaceAll(".", "_")}`), ...facts]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <Used count={model.workspaces} />
        {model.error && (
          <p role="alert" className="text-xs text-danger">
            {model.error}
          </p>
        )}
        {model.downloading && (
          <div
            role="progressbar"
            aria-label={t("embeddings.downloading", { name: model.name })}
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-muted"
          >
            <div className="h-full bg-accent transition-[width]" style={{ width: `${percent}%` }} />
          </div>
        )}
      </div>
      {model.downloading ? (
        <Button variant="secondary" size="sm" onClick={onStop}>
          {t("embeddings.stop", { percent })}
        </Button>
      ) : model.installed ? (
        !model.included && (
          <IconButton
            label={t("embeddings.remove_named", { name: model.name })}
            icon={<Trash2 size={16} aria-hidden />}
            disabled={model.workspaces > 0}
            onClick={onRemove}
          />
        )
      ) : (
        <Button
          variant="secondary"
          size="sm"
          icon={<Download size={16} aria-hidden />}
          disabled={!canDownload}
          aria-label={t("embeddings.download_named", { name: model.name })}
          onClick={onDownload}
        >
          {t("embeddings.download")}
        </Button>
      )}
    </li>
  );
}
