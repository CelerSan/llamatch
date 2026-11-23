import { useEffect } from "react";
import { getPreferences } from "../api/preferences.ts";
import { useAuth } from "../auth/AuthContext.ts";
import { chooseTheme } from "./theme.ts";

/** Once logged in, applies the theme saved with the account (it may come from another
 * device). Renders nothing. */
export default function ThemeSync() {
  const { user } = useAuth();
  const ready = !!user && user.role !== "pending" && !user.must_change_password;
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    getPreferences()
      .then((preferences) => !cancelled && chooseTheme(preferences.theme))
      .catch(() => {
        // Keep the theme of this browser.
      });
    return () => {
      cancelled = true;
    };
  }, [ready, user?.id]);
  return null;
}
