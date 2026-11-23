import { useState } from "react";
import { useTranslation } from "react-i18next";
import { savePreferences } from "../api/preferences.ts";
import Select from "../components/ui/Select.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import { AUTOMATIC, chooseLanguage, languageNames, languages, rememberedChoice } from "../i18n/index.ts";

/** « Langue » of the account page (step 33e): automatic (the browser's language) or one of the
 * languages found in locales/. Applied at once, then saved with the account. */
export default function LanguageSection() {
  const { t } = useTranslation("account");
  const notify = useToast();
  const [choice, setChoice] = useState(rememberedChoice);

  function change(next: string) {
    setChoice(next);
    void chooseLanguage(next);
    savePreferences({ language: next }).catch((error: Error) => {
      notify({ title: t("language.save_failed"), description: error.message, tone: "error" });
    });
  }

  return (
    <Select
      label={t("language.label")}
      hint={t("language.hint")}
      value={choice}
      onChange={(event) => change(event.target.value)}
    >
      <option value={AUTOMATIC}>{t("language.automatic")}</option>
      {languages.map((code) => (
        <option key={code} value={code} lang={code}>
          {languageNames[code]}
        </option>
      ))}
    </Select>
  );
}
