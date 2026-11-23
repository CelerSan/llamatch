import i18n from "../i18n/index.ts";

import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { SlidersHorizontal } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { Link } from "react-router";
import type { AvailableModel } from "../api/chat.ts";
import {
  modelSettingsKey,
  parseNumber,
  saveMySettings,
  type SettingsForModel,
} from "../api/modelSettings.ts";
import { useAuth } from "../auth/AuthContext.ts";
import Button from "../components/ui/Button.tsx";
import TextArea from "../components/ui/TextArea.tsx";
import TextField from "../components/ui/TextField.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import { modelKey } from "./modelChoice.ts";
import ComposerPanel from "./ComposerPanel.tsx";
import ComposerPill from "./ComposerPill.tsx";
import { useModelSettings } from "./useModelSettings.ts";

function defaultHint(value: number | string | null, unit = "") {
  return value === null || value === ""
    ? i18n.t("chat:settings.server_default")
    : i18n.t("chat:settings.default_value", { value: `${value}${unit}` });
}

function SettingsForm({ formId, model, settings, onDone, onPending }: {
  formId: string;
  model: AvailableModel;
  settings: SettingsForModel;
  onDone: () => void;
  onPending: (pending: boolean) => void;
}) {
  const { t } = useTranslation(["chat", "common"]);
  const queryClient = useQueryClient();
  const notify = useToast();
  const isAdmin = useAuth().user?.role === "admin";
  const [temperature, setTemperature] = useState(settings.mine.temperature?.toString() ?? "");
  const [prompt, setPrompt] = useState(settings.mine.system_prompt ?? "");
  const parsed = parseNumber(temperature);
  const temperatureError =
    parsed !== null && (Number.isNaN(parsed) || parsed < 0 || parsed > 2)
      ? t("settings.temperature_range")
      : null;
  const save = useMutation({
    onMutate: () => onPending(true),
    onSettled: () => onPending(false),
    mutationFn: () =>
      saveMySettings(model.provider_id, model.model_id, {
        temperature: parsed,
        system_prompt: prompt.trim() || null,
        // The tools are chosen from the « Outils » pill: kept as they are.
        excluded_tools: settings.mine.excluded_tools ?? [],
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(modelSettingsKey(model.provider_id, model.model_id), saved);
      notify({ title: t("settings.saved"), tone: "success" });
      onDone();
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!temperatureError) save.mutate();
  }

  return (
    <form id={formId} onSubmit={onSubmit} className="space-y-4">
      <TextField
        label={t("settings.temperature")}
        inputMode="decimal"
        placeholder={defaultHint(settings.defaults.temperature)}
        hint={t("settings.temperature_hint")}
        error={temperatureError}
        value={temperature}
        onChange={(event) => setTemperature(event.target.value)}
      />
      <TextArea
        label={t("settings.system_prompt")}
        rows={5}
        placeholder={settings.defaults.system_prompt ?? t("settings.system_prompt_none")}
        hint={t("settings.system_prompt_hint")}
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
      />
      {save.isError && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {save.error.message}
        </p>
      )}
      {isAdmin && (
        <Link
          to={`/admin/models?model=${encodeURIComponent(modelKey(model))}`}
          className="inline-block text-sm text-accent-strong underline-offset-4 hover:underline"
          onClick={onDone}
        >
          {t("settings.defaults_for_all")}
        </Link>
      )}
    </form>
  );
}

/** « Réglages » pill of the composer: the user's own temperature and system prompt for this
 * model (administrators also reach the defaults for everyone from here). */
export default function ModelSettingsButton({ model }: { model: AvailableModel | null }) {
  const { t } = useTranslation(["chat", "common"]);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const formId = useId();
  const settings = useModelSettings(model);
  if (!model) return null;
  const custom =
    settings.data?.mine.temperature != null || !!settings.data?.mine.system_prompt;
  return (
    <ComposerPanel
      title={t("settings.title", { model: model.model_id })}
      description={t("settings.description")}
      open={open}
      onOpenChange={setOpen}
      footer={
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
            {t("common:actions.cancel")}
          </Button>
          <Button size="sm" type="submit" form={formId} loading={saving} disabled={!settings.data}>
            {t("common:actions.save")}
          </Button>
        </div>
      }
      trigger={
        <ComposerPill
          aria-label={t("settings.button")}
          icon={<SlidersHorizontal aria-hidden />}
          label={t("settings.short")}
          active={custom}
          dot={custom}
        />
      }
    >
      {settings.isPending && <p className="text-sm text-fg-muted">{t("common:loading")}</p>}
      {settings.isError && (
        <p role="alert" className="text-sm text-danger">
          {settings.error.message}
        </p>
      )}
      {settings.data && (
        <SettingsForm
          key={modelKey(model)}
          formId={formId}
          onPending={setSaving}
          model={model}
          settings={settings.data}
          onDone={() => setOpen(false)}
        />
      )}
    </ComposerPanel>
  );
}
