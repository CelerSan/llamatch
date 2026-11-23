import { useEffect } from "react";
import { getPreferences } from "../api/preferences.ts";
import { useAuth } from "../auth/AuthContext.ts";
import { chooseLanguage } from "./index.ts";

/** Once logged in, applies the language saved with the account (it may come from another
 * device). Renders nothing. */
export default function LanguageSync() {
  const { user } = useAuth();
  const ready = !!user && user.role !== "pending" && !user.must_change_password;
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    getPreferences()
      .then((preferences) => {
        if (!cancelled) void chooseLanguage(preferences.language ?? "auto");
      })
      .catch(() => {
        // Keep the language of this browser.
      });
    return () => {
      cancelled = true;
    };
  }, [ready, user?.id]);
  return null;
}
