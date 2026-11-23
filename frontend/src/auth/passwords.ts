import i18n from "../i18n/index.ts";

/** Must match MIN_PASSWORD_LENGTH in backend/llamatch/security.py. */
export const MIN_PASSWORD_LENGTH = 10;

/** Returns an error message, or null when the new password is acceptable. */
export function checkNewPassword(password: string, confirmation: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return i18n.t("common:password.too_short", { min: MIN_PASSWORD_LENGTH });
  }
  if (password !== confirmation) return i18n.t("common:password.different");
  return null;
}
