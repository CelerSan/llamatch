import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Files } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { type AvailableModel, listModels } from "../api/chat.ts";
import {
  documentsKey,
  getIndexSettings,
  type IndexSettings,
  type IndexSettingsInput,
  indexSettingsKey,
  listDocuments,
  saveIndexSettings,
} from "../api/documents.ts";
import { parseNumber } from "../api/modelSettings.ts";
import type { Workspace } from "../api/workspaces.ts";
import { modelKey } from "../chat/modelChoice.ts";
import Button from "../components/ui/Button.tsx";
import Select from "../components/ui/Select.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import TextField from "../components/ui/TextField.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import { useUnsavedChanges } from "../unsaved/unsavedContext.ts";
import SettingsCard from "../pages/admin/SettingsCard.tsx";
import SettingsSection from "./SettingsSection.tsx";

// Values of the list of models: "local" (the one of the image), "none", then these.
const LOCAL = "local:";
const API = "api:";
const MIN_SIZE = 200; // same limits as the server
const MAX_SIZE = 4000;
const MAX_RESULTS = 20;

/** How the documents of the workspace are indexed (step 45): who computes the embeddings, and
 * how the texts are cut. */
export default function DocumentSettings({ workspace }: { workspace: Workspace }) {
  const { t } = useTranslation("documents");
  const settings = useQuery({
    queryKey: indexSettingsKey(workspace.id),
    queryFn: () => getIndexSettings(workspace.id),
  });
  if (settings.data) {
    // A fresh form once saved.
    return (
      <Form key={JSON.stringify(settings.data)} workspace={workspace} saved={settings.data} />
    );
  }
  return (
    <SettingsSection
      titleId="workspace-documents"
      title={t("title")}
      description={t("index.text")}
      icon={<Files aria-hidden />}
    >
      {settings.isError ? (
        <p role="alert" className="text-sm text-danger">
          {settings.error.message}
        </p>
      ) : (
        <Spinner size={24} />
      )}
    </SettingsSection>
  );
}

function byProvider(models: AvailableModel[]) {
  const groups = new Map<string, AvailableModel[]>();
  for (const model of models)
    groups.set(model.provider_name, [...(groups.get(model.provider_name) ?? []), model]);
  return [...groups.entries()];
}

function engineValue(settings: IndexSettings): string {
  if (settings.engine === "local" && settings.model) return `${LOCAL}${settings.model}`;
  if (settings.engine === "api") return `${API}${settings.server_id}`;
  if (settings.engine !== "provider") return settings.engine;
  return modelKey({ provider_id: settings.provider_id!, model_id: settings.model! });
}

/** What the chosen line of the list means for the server. */
function engineOf(value: string, models: AvailableModel[], saved: IndexSettings) {
  const nothing = { provider_id: null, server_id: null, model: null };
  if (value === "local" || value === "none") return { ...nothing, engine: value } as const;
  if (value.startsWith(LOCAL))
    return { ...nothing, engine: "local", model: value.slice(LOCAL.length) } as const;
  if (value.startsWith(API))
    return { ...nothing, engine: "api", server_id: Number(value.slice(API.length)) } as const;
  const chosen = models.find((m) => modelKey(m) === value);
  return {
    ...nothing,
    engine: "provider",
    provider_id: chosen?.provider_id ?? saved.provider_id,
    model: chosen?.model_id ?? saved.model,
  } as const;
}

function Form({ workspace, saved }: { workspace: Workspace; saved: IndexSettings }) {
  const { t } = useTranslation(["documents", "common"]);
  const queryClient = useQueryClient();
  const notify = useToast();
  const models = useQuery({ queryKey: ["models"], queryFn: listModels });
  const documents = useQuery({
    queryKey: documentsKey(workspace.id),
    queryFn: () => listDocuments(workspace.id),
  });
  const before = {
    engine: engineValue(saved),
    size: String(saved.chunk_size),
    overlap: String(saved.chunk_overlap),
    use: saved.use,
    results: String(saved.results),
    score: String(Math.round(saved.min_score * 100)),
  };
  const [draft, setDraft] = useState(before);
  const change = (part: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...part }));

  const size = parseNumber(draft.size) ?? NaN;
  const overlap = parseNumber(draft.overlap) ?? NaN;
  const sizeError = !Number.isInteger(size) || size < MIN_SIZE || size > MAX_SIZE;
  const overlapError = !Number.isInteger(overlap) || overlap < 0 || overlap > size / 2;
  const results = parseNumber(draft.results) ?? NaN;
  const score = parseNumber(draft.score) ?? NaN;
  const resultsError = !Number.isInteger(results) || results < 1 || results > MAX_RESULTS;
  const scoreError = !(score >= 0 && score <= 100);
  const invalid = sizeError || overlapError || resultsError || scoreError;
  // The number of results and the lowest score do not touch the index.
  const reindex =
    draft.engine !== before.engine ||
    draft.size !== before.size ||
    draft.overlap !== before.overlap;
  const dirty = JSON.stringify(draft) !== JSON.stringify(before);
  const again = documents.data?.filter((d) => d.chars > 0).length ?? 0;

  const list = models.data ?? [];
  // The saved one stays in the list, even when it is no longer installed.
  const missing =
    saved.engine === "local" && saved.model && !saved.local_models.includes(saved.model);
  const localModels = missing ? [saved.model!, ...saved.local_models] : saved.local_models;
  const known = list.some((m) => modelKey(m) === before.engine);
  const save = useMutation({
    mutationFn: (settings: IndexSettingsInput) =>
      saveIndexSettings(workspace.id, settings),
    onSuccess: (settings) => {
      notify({ title: t("index.saved"), tone: "success" });
      queryClient.setQueryData(indexSettingsKey(workspace.id), settings);
      void queryClient.invalidateQueries({ queryKey: documentsKey(workspace.id) });
    },
  });

  const saveAll = () =>
    save
      .mutateAsync({
        ...engineOf(draft.engine, list, saved),
        chunk_size: size,
        chunk_overlap: overlap,
        results,
        min_score: score / 100,
        use: draft.use,
      })
      .then(
        () => true,
        () => false, // the reason is shown in the form
      );
  const savable = dirty && !invalid;
  useUnsavedChanges(dirty, savable ? saveAll : undefined);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (savable) void saveAll();
  }

  return (
    <SettingsCard
      titleId="workspace-documents"
      title={t("title")}
      description={t("index.text")}
      icon={<Files aria-hidden />}
      onSubmit={onSubmit}
      dirty={dirty}
      actions={
        <Button
          type="submit"
          loading={save.isPending}
          disabled={!savable}
        >
          {t("common:actions.save")}
        </Button>
      }
    >
      <Select
        label={t("index.engine")}
        hint={t("index.engine_hint")}
        value={draft.engine}
        disabled={models.isPending}
        onChange={(event) => {
          save.reset();
          change({ engine: event.target.value });
        }}
      >
        {(saved.local_model || (saved.engine === "local" && !saved.model)) && (
          <option value="local">
            {saved.local_model
              ? t("index.local", { model: saved.local_model })
              : t("index.local_missing")}
          </option>
        )}
        {localModels.map((name) => (
          <option key={name} value={`${LOCAL}${name}`}>
            {t("index.local_added", { model: name })}
          </option>
        ))}
        {saved.servers.map((server) => (
          <option key={server.id} value={`${API}${server.id}`}>
            {t("index.server", { name: server.name, model: server.model })}
          </option>
        ))}
        <option value="none">{t("index.none")}</option>
        {saved.engine === "provider" && !known && (
          <option value={before.engine}>{saved.model}</option>
        )}
        {byProvider(list).map(([provider, group]) => (
          <optgroup key={provider} label={provider}>
            {group.map((m) => (
              <option key={modelKey(m)} value={modelKey(m)}>
                {m.model_id}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t("index.size")}
          hint={t("index.size_hint")}
          inputMode="numeric"
          value={draft.size}
          error={sizeError ? t("index.size_error", { min: MIN_SIZE, max: MAX_SIZE }) : undefined}
          onChange={(event) => change({ size: event.target.value })}
        />
        <TextField
          label={t("index.overlap")}
          hint={t("index.overlap_hint")}
          inputMode="numeric"
          value={draft.overlap}
          error={overlapError ? t("index.overlap_error") : undefined}
          onChange={(event) => change({ overlap: event.target.value })}
        />
        <TextField
          label={t("index.results")}
          hint={t("index.results_hint")}
          inputMode="numeric"
          value={draft.results}
          error={resultsError ? t("index.size_error", { min: 1, max: MAX_RESULTS }) : undefined}
          onChange={(event) => change({ results: event.target.value })}
        />
        <TextField
          label={t("index.score")}
          hint={t("index.score_hint")}
          inputMode="numeric"
          value={draft.score}
          error={scoreError ? t("index.size_error", { min: 0, max: 100 }) : undefined}
          onChange={(event) => change({ score: event.target.value })}
        />
      </div>
      <Select
        label={t("index.use")}
        hint={t(draft.use === "tool" ? "index.use_tool_hint" : "index.use_auto_hint")}
        value={draft.use}
        onChange={(event) => change({ use: event.target.value as IndexSettings["use"] })}
      >
        <option value="auto">{t("index.use_auto")}</option>
        <option value="tool">{t("index.use_tool")}</option>
      </Select>
      {reindex && again > 0 && (
        <p role="status" className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          {t("index.again", { count: again })}
        </p>
      )}
      {save.isError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {save.error.message}
        </p>
      )}
    </SettingsCard>
  );
}
