import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { getTTSSettings, setTTSSettings, type TTSSettings } from "../../api/tts.ts";
import { speechPlayer, useSpeechState } from "../../chat/speechPlayer.ts";
import { ttsStatusKey } from "../../chat/useSpeech.ts";
import { Volume2 } from "lucide-react";
import Badge from "../../components/ui/Badge.tsx";
import Button from "../../components/ui/Button.tsx";
import Switch from "../../components/ui/Switch.tsx";
import TextField from "../../components/ui/TextField.tsx";
import { useToast } from "../../components/ui/toastContext.ts";
import SettingsCard, { FieldGroup } from "./SettingsCard.tsx";
import TranscriptionSection from "./TranscriptionSection.tsx";
import VideoSection from "./VideoSection.tsx";

const SAMPLE_KEY = "admin-audio-sample";

type Form = Omit<TTSSettings, "api_key_last4"> & { api_key: string; removeKey: boolean };

function formOf(saved: TTSSettings): Form {
  const { enabled, base_url, model, voice, speed } = saved;
  return { enabled, base_url, model, voice, speed, api_key: "", removeKey: false };
}

/** Administration > Audio et vidéo: the speech server used by « Lire à voix haute » — any server with an
 * OpenAI-compatible POST /v1/audio/speech (Piper, Kokoro-FastAPI, openedai-speech, OpenAI…),
 * separate from the chat providers. */
export default function AudioPage() {
  const { t } = useTranslation(["admin", "common"]);
  const saved = useQuery({ queryKey: ["admin", "tts"], queryFn: getTTSSettings });
  if (saved.isError) {
    return <p role="alert" className="text-danger">{t("audio.read_failed")}</p>;
  }
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {saved.data ? <AudioForm saved={saved.data} /> : null}
      <TranscriptionSection />
      <VideoSection />
    </div>
  );
}

function AudioForm({ saved }: { saved: TTSSettings }) {
  const { t } = useTranslation(["admin", "common"]);
  const queryClient = useQueryClient();
  const notify = useToast();
  const [form, setForm] = useState<Form>(() => formOf(saved));
  const [saving, setSaving] = useState(false);
  const sample = useSpeechState(SAMPLE_KEY);

  const update = (changes: Partial<Form>) => setForm({ ...form, ...changes });

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    const { api_key, removeKey, ...settings } = form;
    try {
      const result = await setTTSSettings({
        ...settings,
        ...(removeKey ? { api_key: "" } : api_key.trim() ? { api_key: api_key.trim() } : {}),
      });
      setForm(formOf(result));
      queryClient.setQueryData(["admin", "tts"], result);
      void queryClient.invalidateQueries({ queryKey: ttsStatusKey });
      notify({ title: t("audio.saved"), tone: "success" });
    } catch (error) {
      notify({
        title: t("audio.save_failed"),
        description: (error as Error).message,
        tone: "error",
      });
    } finally {
      setSaving(false);
    }
  }

  function testVoice() {
    if (sample !== "idle") {
      speechPlayer.stop();
      return;
    }
    speechPlayer.play(SAMPLE_KEY, t("audio.sample")).catch((error: Error) => {
      notify({ title: t("audio.sample_failed"), description: error.message, tone: "error" });
    });
  }

  const dirty = JSON.stringify(form) !== JSON.stringify(formOf(saved));
  return (
    <SettingsCard
      titleId="tts-title"
      title={t("audio.title")}
      icon={<Volume2 aria-hidden />}
      description={t("audio.description")}
      status={saved.enabled ? <Badge tone="success">{t("state.enabled")}</Badge> : <Badge>{t("state.disabled")}</Badge>}
      onSubmit={(event) => void onSubmit(event)}
      dirty={dirty}
      actions={
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={dirty || !saved.enabled}
            onClick={testVoice}
          >
            {sample === "idle" ? t("audio.play_sample") : t("audio.stop_sample")}
          </Button>
          <Button type="submit" disabled={saving || !dirty}>
            {t("common:actions.save")}
          </Button>
        </>
      }
      footnote={dirty && form.enabled ? t("audio.save_first") : null}
    >
      <Switch
        label={t("audio.enable")}
        checked={form.enabled}
        onCheckedChange={(enabled) => update({ enabled })}
      />
      {form.enabled && (
        <>
          <FieldGroup legend={t("audio.server")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label={t("audio.address")}
                hint={t("audio.address_hint")}
                placeholder="http://localhost:5000/v1"
                value={form.base_url}
                required
                onChange={(event) => update({ base_url: event.target.value })}
              />
              <TextField
                label={t("audio.key")}
                hint={
                  saved.api_key_last4
                    ? t("keys.saved", { last4: saved.api_key_last4 })
                    : t("keys.optional_hint")
                }
                type="password"
                autoComplete="off"
                value={form.api_key}
                disabled={form.removeKey}
                onChange={(event) => update({ api_key: event.target.value })}
              />
            </div>
            {saved.api_key_last4 && (
              <Switch
                label={t("audio.remove_key")}
                checked={form.removeKey}
                onCheckedChange={(removeKey) => update({ removeKey, api_key: "" })}
              />
            )}
          </FieldGroup>
          <FieldGroup legend={t("audio.voice_group")}>
            <div className="grid gap-4 sm:grid-cols-[1fr_1fr_8rem]">
              <TextField
                label={t("audio.model")}
                placeholder={t("audio.model_placeholder")}
                value={form.model}
                required
                onChange={(event) => update({ model: event.target.value })}
              />
              <TextField
                label={t("audio.voice")}
                placeholder={t("audio.voice_placeholder")}
                value={form.voice}
                required
                onChange={(event) => update({ voice: event.target.value })}
              />
              <TextField
                label={t("audio.speed")}
                hint={t("audio.speed_hint")}
                type="number"
                min={0.25}
                max={4}
                step={0.05}
                value={form.speed}
                required
                onChange={(event) => update({ speed: Number(event.target.value) })}
              />
            </div>
          </FieldGroup>
        </>
      )}
    </SettingsCard>
  );
}
