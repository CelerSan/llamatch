import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { readAsDataUrl } from "../api/attachments.ts";
import { type AvailableModel, listModels } from "../api/chat.ts";
import { parseNumber } from "../api/modelSettings.ts";
import {
  AVATAR_ACCEPT,
  createPersona,
  deletePersonaAvatar,
  type Persona,
  type PersonaInput,
  PERSONAS_KEY,
  savePersonaAvatar,
  updatePersona,
} from "../api/personas.ts";
import type { ToolRules } from "../api/tools.ts";
import { WORKSPACES_KEY } from "../api/workspaces.ts";
import { modelKey } from "../chat/modelChoice.ts";
import ToolPermissions from "../components/ToolPermissions.tsx";
import Avatar from "../components/ui/Avatar.tsx";
import Button from "../components/ui/Button.tsx";
import Dialog from "../components/ui/Dialog.tsx";
import Select from "../components/ui/Select.tsx";
import TextArea from "../components/ui/TextArea.tsx";
import TextField from "../components/ui/TextField.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import { useConfirmLeave, useUnsavedChanges } from "../unsaved/unsavedContext.ts";
import { useWorkspaces } from "../workspaces/workspacesContext.ts";

const MAX_PROMPT = 20_000; // same limit as the server
const MAX_AVATAR_MB = 10;

/** Creates a persona, or changes `persona`. */
export default function PersonaDialog({
  persona,
  open,
  onOpenChange,
}: {
  persona: Persona | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation("personas");
  return (
    <Dialog
      title={persona ? t("form.edit_title", { name: persona.name }) : t("form.new_title")}
      open={open}
      onOpenChange={onOpenChange}
      keepsInput
      className="flex max-h-[calc(100dvh-2rem)] flex-col [&>div:last-child]:min-h-0 [&>div:last-child]:overflow-y-auto"
    >
      {open && <PersonaForm persona={persona} onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function byProvider(models: AvailableModel[]) {
  const groups = new Map<string, AvailableModel[]>();
  for (const model of models)
    groups.set(model.provider_name, [...(groups.get(model.provider_name) ?? []), model]);
  return [...groups.entries()];
}

function PersonaForm({ persona, onDone }: { persona: Persona | null; onDone: () => void }) {
  const { t } = useTranslation(["personas", "common"]);
  const queryClient = useQueryClient();
  const notify = useToast();
  const { workspaces } = useWorkspaces();
  const models = useQuery({ queryKey: ["models"], queryFn: listModels });

  const own =
    persona && persona.provider_id !== null
      ? modelKey({ provider_id: persona.provider_id, model_id: persona.model })
      : "";
  const [name, setName] = useState(persona?.name ?? "");
  const [model, setModel] = useState(own);
  const [prompt, setPrompt] = useState(persona?.system_prompt ?? "");
  const [workspace, setWorkspace] = useState(persona?.workspace_id ?? "");
  const [temperature, setTemperature] = useState(persona?.temperature?.toString() ?? "");
  const [topP, setTopP] = useState(persona?.top_p?.toString() ?? "");
  const [maxTokens, setMaxTokens] = useState(persona?.max_tokens?.toString() ?? "");
  const [rules, setRules] = useState<ToolRules>({
    allowed_tools: persona?.allowed_tools ?? null,
    tool_modes: persona?.tool_modes ?? {},
  });
  // undefined: unchanged; null: removed; else the new picture (data URL).
  const [picture, setPicture] = useState<string | null | undefined>(undefined);
  const [pictureError, setPictureError] = useState<string | null>(null);
  // Set once the persona is created, so that a second try after a refused picture changes it.
  const [created, setCreated] = useState<Persona | null>(null);

  const offered = (models.data ?? []).filter((m) => !m.hidden || modelKey(m) === own);
  const missing = own !== "" && !offered.some((m) => modelKey(m) === own);
  const chosen = offered.find((m) => modelKey(m) === model);
  const target =
    chosen ??
    (missing && model === own && persona
      ? { provider_id: persona.provider_id!, model_id: persona.model }
      : null);

  const numbers = {
    temperature: parseNumber(temperature),
    top_p: parseNumber(topP),
    max_tokens: parseNumber(maxTokens),
  };
  const outside = (value: number | null, ok: (v: number) => boolean) =>
    value !== null && (Number.isNaN(value) || !ok(value));
  const errors = {
    temperature: outside(numbers.temperature, (v) => v >= 0 && v <= 2) && t("form.temperature_error"),
    top_p: outside(numbers.top_p, (v) => v > 0 && v <= 1) && t("form.top_p_error"),
    max_tokens:
      outside(numbers.max_tokens, (v) => Number.isInteger(v) && v >= 1) && t("form.max_tokens_error"),
  };
  const ready = name.trim() !== "" && target !== null && !Object.values(errors).some(Boolean);

  const save = useMutation({
    mutationFn: async (input: PersonaInput) => {
      const existing = persona ?? created;
      let saved = existing ? await updatePersona(existing.id, input) : await createPersona(input);
      if (!existing) setCreated(saved);
      if (picture) saved = await savePersonaAvatar(saved.id, picture);
      else if (picture === null && saved.avatar_url) saved = await deletePersonaAvatar(saved.id);
      return saved;
    },
    onSuccess: () => {
      notify({ title: persona ? t("saved") : t("created"), tone: "success" });
      onDone();
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: PERSONAS_KEY });
      // Reserved for one workspace: the others may have lost their default persona.
      void queryClient.invalidateQueries({ queryKey: WORKSPACES_KEY });
    },
  });

  const input: PersonaInput | null =
    ready && target
      ? {
          name: name.trim(),
          provider_id: target.provider_id,
          model: target.model_id,
          system_prompt: prompt.trim() || null,
          ...numbers,
          workspace_id: workspace || null,
          ...rules,
        }
      : null;

  const typed = JSON.stringify([name, model, prompt, workspace, temperature, topP, maxTokens, rules]);
  const [initial] = useState(typed);
  const confirmLeave = useConfirmLeave();
  useUnsavedChanges(
    typed !== initial || picture !== undefined,
    input
      ? () =>
          save.mutateAsync(input).then(
            () => true,
            () => false, // the reason is shown in the form
          )
      : undefined,
  );

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (input) save.mutate(input);
  }

  async function onPicture(file: File | undefined) {
    if (!file) return;
    if (!AVATAR_ACCEPT.split(",").includes(file.type)) return setPictureError(t("form.picture_type"));
    if (file.size > MAX_AVATAR_MB * 1024 * 1024)
      return setPictureError(t("common:files.too_big", { max: MAX_AVATAR_MB }));
    try {
      setPicture(await readAsDataUrl(file));
      setPictureError(null);
    } catch (error) {
      setPictureError((error as Error).message);
    }
  }

  const shownPicture = picture === undefined ? persona?.avatar_url : picture;

  return (
    <form onSubmit={onSubmit} className="space-y-4 p-0.5">
      <div className="flex items-center gap-4">
        <Avatar name={name || "?"} src={shownPicture ?? undefined} size={64} />
        <div className="space-y-1">
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border-strong px-3 text-sm hover:bg-surface-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent">
              {t("form.picture")}
              <input
                type="file"
                accept={AVATAR_ACCEPT}
                className="sr-only"
                onChange={(event) => {
                  void onPicture(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
            </label>
            {shownPicture && (
              <Button size="sm" variant="ghost" onClick={() => setPicture(null)}>
                {t("form.picture_remove")}
              </Button>
            )}
          </div>
          <p className={pictureError ? "text-xs text-danger" : "text-xs text-fg-muted"} role={pictureError ? "alert" : undefined}>
            {pictureError ?? t("form.picture_hint")}
          </p>
        </div>
      </div>
      <TextField
        label={t("form.name")}
        value={name}
        maxLength={100}
        autoComplete="off"
        placeholder={t("form.name_placeholder")}
        onChange={(event) => setName(event.target.value)}
      />
      <Select
        label={t("form.model")}
        value={target || !persona ? model : ""}
        disabled={models.isPending}
        onChange={(event) => setModel(event.target.value)}
      >
        <option value="" disabled>
          {t("form.model_choose")}
        </option>
        {missing && <option value={own}>{t("form.model_missing", { model: persona?.model })}</option>}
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
      <TextArea
        label={t("form.prompt")}
        hint={t("form.prompt_hint")}
        rows={5}
        maxLength={MAX_PROMPT}
        value={prompt}
        placeholder={t("form.prompt_placeholder")}
        onChange={(event) => setPrompt(event.target.value)}
      />
      <Select
        label={t("form.workspace")}
        value={workspace}
        onChange={(event) => setWorkspace(event.target.value)}
      >
        <option value="">{t("form.workspace_all")}</option>
        {workspaces.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </Select>
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField
          label={t("form.temperature")}
          inputMode="decimal"
          placeholder={t("form.model_value")}
          value={temperature}
          error={errors.temperature || undefined}
          onChange={(event) => setTemperature(event.target.value)}
        />
        <TextField
          label={t("form.top_p")}
          inputMode="decimal"
          placeholder={t("form.model_value")}
          value={topP}
          error={errors.top_p || undefined}
          onChange={(event) => setTopP(event.target.value)}
        />
        <TextField
          label={t("form.max_tokens")}
          inputMode="numeric"
          placeholder={t("form.model_value")}
          value={maxTokens}
          error={errors.max_tokens || undefined}
          onChange={(event) => setMaxTokens(event.target.value)}
        />
      </div>
      <ToolPermissions
        collapsed
        rules={rules}
        inherited={() => t("form.tools_inherited")}
        onAllowed={(allowed_tools) => setRules((old) => ({ ...old, allowed_tools }))}
        onMode={(name, mode) =>
          setRules((old) => {
            const modes = { ...old.tool_modes };
            if (mode) modes[name] = mode;
            else delete modes[name];
            return { ...old, tool_modes: modes };
          })
        }
      />
      {save.isError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {save.error.message}
        </p>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="secondary" onClick={() => confirmLeave(onDone)}>
          {t("common:actions.cancel")}
        </Button>
        <Button type="submit" loading={save.isPending} disabled={!ready}>
          {t("common:actions.save")}
        </Button>
      </div>
    </form>
  );
}
