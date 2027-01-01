import { useQuery } from "@tanstack/react-query";
import { SlidersHorizontal } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { type AvailableModel, listModels } from "../api/chat.ts";
import { listPersonas, PERSONAS_KEY } from "../api/personas.ts";
import type { Workspace, WorkspaceChanges } from "../api/workspaces.ts";
import { modelKey } from "../chat/modelChoice.ts";
import Button from "../components/ui/Button.tsx";
import Select from "../components/ui/Select.tsx";
import TextArea from "../components/ui/TextArea.tsx";
import TextField from "../components/ui/TextField.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import SettingsCard from "../pages/admin/SettingsCard.tsx";
import { useUnsavedChanges } from "../unsaved/unsavedContext.ts";
import IconPicker from "./IconPicker.tsx";
import { useSaveWorkspace } from "./useSaveWorkspace.ts";

const MAX_INSTRUCTIONS = 20_000; // same limit as the server

function byProvider(models: AvailableModel[]) {
  const groups = new Map<string, AvailableModel[]>();
  for (const model of models)
    groups.set(model.provider_name, [...(groups.get(model.provider_name) ?? []), model]);
  return [...groups.entries()];
}

/** Name, icon, shared instructions and default model: saved together with « Enregistrer ». */
export default function GeneralSettings({ workspace }: { workspace: Workspace }) {
  const { t } = useTranslation(["workspaces", "common"]);
  const notify = useToast();
  const models = useQuery({ queryKey: ["models"], queryFn: listModels });
  const personas = useQuery({ queryKey: PERSONAS_KEY, queryFn: listPersonas });
  const save = useSaveWorkspace(workspace.id);

  const saved = {
    name: workspace.name,
    icon: workspace.icon,
    instructions: workspace.instructions ?? "",
    model: workspace.default_model
      ? modelKey({
          provider_id: workspace.default_model.provider_id,
          model_id: workspace.default_model.model,
        })
      : "",
    persona: workspace.default_persona_id ?? "",
  };
  const [draft, setDraft] = useState(saved);
  const change = (part: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...part }));

  // Only what changed is sent: a default model that is unavailable today is kept as it is.
  const changes: WorkspaceChanges = {};
  if (draft.name.trim() !== saved.name) changes.name = draft.name.trim();
  if (draft.icon !== saved.icon) changes.icon = draft.icon;
  if (draft.instructions.trim() !== saved.instructions)
    changes.instructions = draft.instructions.trim() || null;
  if (draft.model !== saved.model) {
    const chosen = models.data?.find((m) => modelKey(m) === draft.model);
    changes.default_model = chosen
      ? { provider_id: chosen.provider_id, model: chosen.model_id }
      : null;
  }
  if (draft.persona !== saved.persona) changes.default_persona_id = draft.persona || null;
  const dirty = Object.keys(changes).length > 0;

  const offered = (models.data ?? []).filter((m) => !m.hidden || modelKey(m) === saved.model);
  const missing = saved.model !== "" && !offered.some((m) => modelKey(m) === saved.model);

  async function saveAll() {
    try {
      await save.mutateAsync(changes);
    } catch {
      return false; // the reason is in the notification
    }
    notify({ title: t("settings.saved"), tone: "success" });
    return true;
  }
  const savable = dirty && !!draft.name.trim();
  useUnsavedChanges(dirty, savable ? saveAll : undefined);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (savable) void saveAll();
  }

  return (
    <SettingsCard
      titleId="workspace-general"
      title={t("settings.general")}
      description={t("settings.general_text")}
      icon={<SlidersHorizontal aria-hidden />}
      onSubmit={onSubmit}
      dirty={dirty}
      actions={
        <Button type="submit" loading={save.isPending} disabled={!savable}>
          {t("common:actions.save")}
        </Button>
      }
    >
      <TextField
        label={t("fields.name")}
        value={draft.name}
        maxLength={100}
        autoComplete="off"
        onChange={(event) => change({ name: event.target.value })}
      />
      <IconPicker value={draft.icon} onChange={(icon) => change({ icon })} />
      <TextArea
        label={t("fields.instructions")}
        hint={t("fields.instructions_hint")}
        value={draft.instructions}
        maxLength={MAX_INSTRUCTIONS}
        rows={6}
        placeholder={t("fields.instructions_placeholder")}
        onChange={(event) => change({ instructions: event.target.value })}
      />
      <Select
        label={t("fields.model")}
        hint={t("fields.model_hint")}
        value={draft.model}
        disabled={models.isPending}
        onChange={(event) => change({ model: event.target.value })}
      >
        <option value="">{t("fields.model_none")}</option>
        {missing && (
          <option value={saved.model}>
            {t("fields.model_missing", { model: workspace.default_model?.model })}
          </option>
        )}
        {byProvider(offered).map(([provider, list]) => (
          <optgroup key={provider} label={provider}>
            {list.map((m) => (
              <option key={modelKey(m)} value={modelKey(m)}>
                {m.model_id}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>
      <Select
        label={t("fields.persona")}
        hint={t("fields.persona_hint")}
        value={draft.persona}
        disabled={personas.isPending}
        onChange={(event) => change({ persona: event.target.value })}
      >
        <option value="">{t("fields.persona_none")}</option>
        {(personas.data ?? [])
          .filter((p) => p.workspace_id === null || p.workspace_id === workspace.id)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
      </Select>
    </SettingsCard>
  );
}
