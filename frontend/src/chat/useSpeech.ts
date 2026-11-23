import i18n from "../i18n/index.ts";

import { useQuery } from "@tanstack/react-query";
import { getTTSStatus } from "../api/tts.ts";
import { useToast } from "../components/ui/toastContext.ts";
import type { SpeechControl } from "./MessageActions.tsx";
import { speechPlayer, useSpeechState } from "./speechPlayer.ts";

export const ttsStatusKey = ["tts", "status"] as const;

/** The "read aloud" button of the answer `key`: plays `text`, or stops the reading. */
export function useSpeech(key: string, text: string): SpeechControl {
  const status = useQuery({ queryKey: ttsStatusKey, queryFn: getTTSStatus, staleTime: 60_000 });
  const state = useSpeechState(key);
  const notify = useToast();
  return {
    enabled: status.data?.enabled === true,
    state,
    onToggle: () => {
      if (state !== "idle") {
        speechPlayer.stop();
        return;
      }
      speechPlayer.play(key, text).catch((error: Error) => {
        notify({ title: i18n.t("chat:speech.failed_title"), description: error.message, tone: "error" });
      });
    },
  };
}
