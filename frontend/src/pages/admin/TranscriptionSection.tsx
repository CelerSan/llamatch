import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import type { TranscriptionEngine } from "../../api/modelSettings.ts";
import {
  getTranscription,
  setTranscription,
  type TranscriptionSettings,
} from "../../api/transcription.ts";
import { dictationKey } from "../../api/stt.ts";
import { Mic } from "lucide-react";
import Badge from "../../components/ui/Badge.tsx";
import Button from "../../components/ui/Button.tsx";
import Select from "../../components/ui/Select.tsx";
import Switch from "../../components/ui/Switch.tsx";
import TextField from "../../components/ui/TextField.tsx";
import { useToast } from "../../components/ui/toastContext.ts";
import SettingsCard, { FieldGroup } from "./SettingsCard.tsx";

const KEY = ["admin", "transcription"];

type Form = {
  engine: TranscriptionEngine;
  local_model: string;
  language: string;
  api_base_url: string;
  api_model: string;
  api_key: string;
  removeKey: boolean;
};

function formOf(saved: TranscriptionSettings): Form {
  const { engine, local_model, language, api_base_url, api_model } = saved;
  return { engine, local_model, language, api_base_url, api_model, api_key: "", removeKey: false };
}

/** Administration > Audio et vidéo: how audio recordings sent with a message, and dictation
 * (step 65), are turned into text. Each model can choose otherwise for files (Administration > Modèles). */
export default function TranscriptionSection() {
  const { t } = useTranslation(["admin", "common"]);
  const saved = useQuery({ queryKey: KEY, queryFn: getTranscription });
  if (saved.isError) {
    return <p role="alert" className="text-danger">{t("transcription.read_failed")}</p>;
  }
  return saved.data ? <TranscriptionForm saved={saved.data} /> : null;
}

function TranscriptionForm({ saved }: { saved: TranscriptionSettings }) {
  const { t } = useTranslation(["admin", "common"]);
  const queryClient = useQueryClient();
  const notify = useToast();
  const [form, setForm] = useState<Form>(() => formOf(saved));
  const [saving, setSaving] = useState(false);
  const update = (changes: Partial<Form>) => setForm({ ...form, ...changes });
  const hasLocal = saved.local_models.length > 0;
  const dirty = JSON.stringify(form) !== JSON.stringify(formOf(saved));

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    const { api_key, removeKey, ...settings } = form;
    try {
      const result = await setTranscription({
        ...settings,
        ...(removeKey ? { api_key: "" } : api_key.trim() ? { api_key: api_key.trim() } : {}),
      });
      setForm(formOf(result));
      queryClient.setQueryData(KEY, result);
      void queryClient.invalidateQueries({ queryKey: dictationKey }); // the microphone button
      notify({ title: t("transcription.saved"), tone: "success" });
    } catch (error) {
      notify({
        title: t("transcription.save_failed"),
        description: (error as Error).message,
        tone: "error",
      });
    } finally {
      setSaving(false);
    }
  }

  const state =
    saved.engine === "local" ? (
      <Badge tone="success">{t("transcription.state_local")}</Badge>
    ) : saved.engine === "api" ? (
      <Badge tone="success">{t("transcription.state_api")}</Badge>
    ) : (
      <Badge>{t("state.disabled")}</Badge>
    );
  return (
    <SettingsCard
      titleId="transcription-title"
      title={t("transcription.title")}
      icon={<Mic aria-hidden />}
      description={t("transcription.description")}
      status={state}
      onSubmit={(event) => void onSubmit(event)}
      dirty={dirty}
      actions={
        <Button type="submit" disabled={saving || !dirty}>
          {t("common:actions.save")}
        </Button>
      }
    >
      <Select
        label={t("transcription.engine")}
        value={form.engine}
        onChange={(event) => update({ engine: event.target.value as TranscriptionEngine })}
      >
        <option value="local" disabled={!hasLocal}>
          {hasLocal ? t("transcription.engine_local") : t("transcription.engine_local_missing")}
        </option>
        <option value="api">{t("transcription.engine_api")}</option>
        <option value="off">{t("transcription.engine_off")}</option>
      </Select>
      {form.engine === "local" && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label={t("transcription.whisper_model")}
            hint={t("transcription.whisper_hint")}
            value={form.local_model || saved.local_models[0]}
            onChange={(event) => update({ local_model: event.target.value })}
          >
            {saved.local_models.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
          <LanguageField value={form.language} onChange={(language) => update({ language })} />
        </div>
      )}
      {form.engine === "api" && (
        <>
          <FieldGroup legend={t("transcription.server")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label={t("transcription.address")}
                placeholder="http://localhost:8000/v1"
                value={form.api_base_url}
                required
                onChange={(event) => update({ api_base_url: event.target.value })}
              />
              <TextField
                label={t("transcription.key")}
                type="password"
                autoComplete="off"
                hint={
                  saved.api_key_last4
                    ? t("keys.saved", { last4: saved.api_key_last4 })
                    : t("keys.optional_hint")
                }
                value={form.api_key}
                disabled={form.removeKey}
                onChange={(event) => update({ api_key: event.target.value })}
              />
            </div>
            {saved.api_key_last4 && (
              <Switch
                label={t("transcription.remove_key")}
                checked={form.removeKey}
                onCheckedChange={(removeKey) => update({ removeKey, api_key: "" })}
              />
            )}
          </FieldGroup>
          <FieldGroup legend={t("transcription.model_group")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label={t("transcription.model")}
                placeholder={t("transcription.model_placeholder")}
                value={form.api_model}
                onChange={(event) => update({ api_model: event.target.value })}
              />
              <LanguageField value={form.language} onChange={(language) => update({ language })} />
            </div>
          </FieldGroup>
        </>
      )}
    </SettingsCard>
  );
}

function LanguageField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation(["admin", "common"]);
  return (
    <TextField
      label={t("transcription.language")}
      placeholder={t("transcription.language_placeholder")}
      hint={t("transcription.language_hint")}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
