import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { getAdminSettings, updateAdminSettings } from "../../api/admin.ts";
import type { RegistrationMode } from "../../api/auth.ts";
import { ApiError } from "../../api/client.ts";
import { errorClass, successClass } from "../../components/ui.ts";

// Names: admin:registration.<mode> and admin:registration.<mode>_help.
const MODES: RegistrationMode[] = ["closed", "approval", "open"];

export default function SettingsPage() {
  const { t } = useTranslation(["admin", "common"]);
  const [mode, setMode] = useState<RegistrationMode | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "error" | "success"; text: string } | null>(
    null,
  );

  useEffect(() => {
    getAdminSettings()
      .then((s) => setMode(s.registration_mode))
      .catch(() => setFeedback({ kind: "error", text: t("registration.read_failed") }));
  }, [t]);

  async function choose(value: RegistrationMode) {
    setFeedback(null);
    try {
      const saved = await updateAdminSettings(value);
      setMode(saved.registration_mode);
      setFeedback({ kind: "success", text: t("registration.saved") });
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof ApiError ? err.message : "Une erreur inattendue est survenue.",
      });
    }
  }

  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 font-semibold">{t("registration.title")}</legend>
      {mode === null && !feedback && <p className="text-fg-muted">{t("common:loading")}</p>}
      {mode !== null &&
        MODES.map((m) => (
          <label
            key={m}
            className="flex cursor-pointer gap-3 rounded-xl bg-surface p-4 ring-1 ring-border"
          >
            <input
              type="radio"
              name="registration_mode"
              value={m}
              checked={mode === m}
              onChange={() => void choose(m)}
            />
            <span>
              <span className="block font-medium">{t(`registration.${m}`)}</span>
              <span className="block text-sm text-fg-muted">{t(`registration.${m}_help`)}</span>
            </span>
          </label>
        ))}
      {feedback && (
        <p
          role={feedback.kind === "error" ? "alert" : "status"}
          className={feedback.kind === "error" ? errorClass : successClass}
        >
          {feedback.text}
        </p>
      )}
    </fieldset>
  );
}
