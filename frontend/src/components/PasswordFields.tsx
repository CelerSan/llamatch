import { useTranslation } from "react-i18next";
import { MIN_PASSWORD_LENGTH } from "../auth/passwords.ts";
import { inputClass } from "./ui.ts";

interface Props {
  password: string;
  confirmation: string;
  onPassword: (value: string) => void;
  onConfirmation: (value: string) => void;
  passwordLabel?: string;
  confirmationLabel?: string;
}

/** "New password" + "confirmation" inputs shared by setup, registration and password changes. */
export default function PasswordFields({
  password,
  confirmation,
  onPassword,
  onConfirmation,
  passwordLabel,
  confirmationLabel,
}: Props) {
  const { t } = useTranslation();
  return (
    <>
      <label className="block space-y-1 text-sm">
        <span>{passwordLabel ?? t("password.label")}</span>
        <input
          className={inputClass}
          type="password"
          value={password}
          onChange={(e) => onPassword(e.target.value)}
          autoComplete="new-password"
          aria-describedby="password-hint"
        />
      </label>
      <p id="password-hint" className="-mt-2 text-xs text-fg-muted">
        {t("password.hint", { min: MIN_PASSWORD_LENGTH })}
      </p>
      <label className="block space-y-1 text-sm">
        <span>{confirmationLabel ?? t("password.confirmation")}</span>
        <input
          className={inputClass}
          type="password"
          value={confirmation}
          onChange={(e) => onConfirmation(e.target.value)}
          autoComplete="new-password"
        />
      </label>
    </>
  );
}
