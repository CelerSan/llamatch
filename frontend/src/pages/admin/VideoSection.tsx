import i18n from "../../i18n/index.ts";

import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import {
  getVideoSettings,
  type MediaHistory,
  setVideoSettings,
  type VideoSettings,
} from "../../api/transcription.ts";
import { Film } from "lucide-react";
import Badge from "../../components/ui/Badge.tsx";
import Button from "../../components/ui/Button.tsx";
import Select from "../../components/ui/Select.tsx";
import TextField from "../../components/ui/TextField.tsx";
import { useToast } from "../../components/ui/toastContext.ts";
import SettingsCard from "./SettingsCard.tsx";

const KEY = ["admin", "video"];

/** Administration > Audio et vidéo: how many still images are kept from each video, and
 * whether older messages send their images, sounds and videos again. */
export default function VideoSection() {
  const { t } = useTranslation(["admin", "common"]);
  const saved = useQuery({ queryKey: KEY, queryFn: getVideoSettings });
  if (saved.isError) {
    return <p role="alert" className="text-danger">{t("video.read_failed")}</p>;
  }
  return saved.data ? <VideoForm saved={saved.data} /> : null;
}

function VideoForm({ saved }: { saved: VideoSettings }) {
  const { t } = useTranslation(["admin", "common"]);
  const queryClient = useQueryClient();
  const notify = useToast();
  const [text, setText] = useState(String(saved.frames));
  const [mediaHistory, setMediaHistory] = useState<MediaHistory>(saved.media_history);
  const value = Number(text);
  const error =
    Number.isInteger(value) && value >= 1 && value <= 32 ? null : i18n.t("admin:video.integer");

  const dirty = text !== String(saved.frames) || mediaHistory !== saved.media_history;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (error) return;
    try {
      const result = await setVideoSettings({ frames: value, media_history: mediaHistory });
      queryClient.setQueryData(KEY, result);
      notify({ title: t("video.saved"), tone: "success" });
    } catch (failure) {
      notify({
        title: t("video.save_failed"),
        description: (failure as Error).message,
        tone: "error",
      });
    }
  }

  return (
    <SettingsCard
      titleId="video-title"
      title={t("video.title")}
      icon={<Film aria-hidden />}
      description={t("video.description")}
      status={<Badge>{t("video.frames_badge", { count: saved.frames })}</Badge>}
      onSubmit={(event) => void onSubmit(event)}
      dirty={dirty}
      actions={
        <Button type="submit" disabled={!!error || !dirty}>
          {t("common:actions.save")}
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t("video.frames")}
          hint={t("video.frames_hint")}
          type="number"
          min={1}
          max={32}
          value={text}
          error={text && error ? error : null}
          onChange={(event) => setText(event.target.value)}
        />
        <Select
          label={t("video.history")}
          hint={t("video.history_hint")}
          value={mediaHistory}
          onChange={(event) => setMediaHistory(event.target.value as MediaHistory)}
        >
          <option value="last">{t("video.history_last")}</option>
          <option value="all">{t("video.history_all")}</option>
        </Select>
      </div>
    </SettingsCard>
  );
}
