import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { savePreferences } from "../api/preferences.ts";
import { dictationKey, type DictationStatus } from "../api/stt.ts";
import Switch from "../components/ui/Switch.tsx";
import { useDictationStatus } from "../dictation/useDictationStatus.ts";
import { useToast } from "../components/ui/toastContext.ts";

/** « Dictée vocale » of the account page (step 65): send the message at once, or not. */
export default function DictationSection() {
  const { t } = useTranslation("account");
  const notify = useToast();
  const cache = useQueryClient();
  const status = useDictationStatus();

  function change(autoSend: boolean) {
    const show = (value: boolean) =>
      cache.setQueryData<DictationStatus>(dictationKey, (old) => old && { ...old, auto_send: value });
    show(autoSend);
    savePreferences({ dictation_send: autoSend }).catch((error: Error) => {
      show(!autoSend);
      notify({ title: t("dictation.save_failed"), description: error.message, tone: "error" });
    });
  }

  return (
    <Switch
      label={t("dictation.auto_send")}
      checked={status?.auto_send ?? false}
      disabled={!status}
      onCheckedChange={change}
    />
  );
}
