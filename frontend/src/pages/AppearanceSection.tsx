import { useTranslation } from "react-i18next";
import { Monitor, Moon, Sun } from "lucide-react";
import { useState } from "react";
import { savePreferences } from "../api/preferences.ts";
import { cn } from "../components/ui/cn.ts";
import { useToast } from "../components/ui/toastContext.ts";
import { chooseTheme, currentTheme, type Theme } from "../theme/theme.ts";

const CHOICES: { value: Theme; icon: typeof Sun }[] = [
  { value: "light", icon: Sun },
  { value: "dark", icon: Moon },
  { value: "system", icon: Monitor },
];

/** Mon compte > Apparence: light, dark or the device's theme, saved with the account
 * (the choices only; the account page gives the card, its title and its help). */
export default function AppearanceSection() {
  const { t } = useTranslation("account");
  const notify = useToast();
  const [theme, setTheme] = useState<Theme>(currentTheme);

  function choose(next: Theme) {
    const previous = theme;
    setTheme(next);
    chooseTheme(next);
    savePreferences({ theme: next }).catch((error: Error) => {
      setTheme(previous);
      chooseTheme(previous);
      notify({ title: t("appearance.save_failed"), description: error.message, tone: "error" });
    });
  }

  // Placed in a card titled « Apparence » (id appearance-title) by the account page.
  return (
    <div role="radiogroup" aria-labelledby="appearance-title" className="grid grid-cols-3 gap-2">
      {CHOICES.map(({ value, icon: Icon }) => (
        <label
          key={value}
          className={cn(
            "flex cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-sm transition-colors",
            "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus",
            theme === value
              ? "border-accent bg-accent-soft font-medium text-accent-strong"
              : "border-border bg-surface text-fg hover:bg-surface-hover",
          )}
        >
          <input
            type="radio"
            name="theme"
            value={value}
            checked={theme === value}
            onChange={() => choose(value)}
            className="sr-only"
          />
          <Icon size={18} aria-hidden />
          {t(`appearance.${value}`)}
        </label>
      ))}
    </div>
  );
}
