import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBlocker } from "react-router";
import Button from "../components/ui/Button.tsx";
import Dialog from "../components/ui/Dialog.tsx";
import { UnsavedContext, type UnsavedEntry, type UnsavedState } from "./unsavedContext.ts";

/** Asks « Enregistrer, quitter sans enregistrer ou continuer ? » before typed text is lost: by
 * another page, by the browser (its own question) or by an action given to `confirmLeave`. */
export default function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const entries = useRef(new Set<UnsavedEntry>());
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [canSave, setCanSave] = useState(false);
  const [saving, setSaving] = useState(false);

  const savable = () => [...entries.current].every((entry) => entry.save());
  // "Replace" navigations are the application's own (logged out, workspace deleted, address
  // completed): there is nothing left to save then.
  const blocker = useBlocker(({ currentLocation, nextLocation, historyAction }) => {
    const ask =
      entries.current.size > 0 &&
      historyAction !== "REPLACE" &&
      currentLocation.pathname !== nextLocation.pathname;
    if (ask) setCanSave(savable());
    return ask;
  });
  const blocked = blocker.state === "blocked";

  useEffect(() => {
    const onLeave = (event: BeforeUnloadEvent) => {
      if (entries.current.size > 0) event.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, []);

  const register = useCallback((entry: UnsavedEntry) => {
    const { current } = entries;
    current.add(entry);
    return () => void current.delete(entry);
  }, []);
  const confirmLeave = useCallback((action: () => void) => {
    if (entries.current.size === 0) return action();
    setCanSave(savable());
    setPending(() => action);
  }, []);
  const state = useMemo<UnsavedState>(() => ({ register, confirmLeave }), [register, confirmLeave]);

  function stay() {
    setPending(null);
    if (blocked) blocker.reset();
  }

  function leave() {
    setPending(null);
    if (blocked) blocker.proceed();
    else pending?.();
  }

  async function saveAndLeave() {
    setSaving(true);
    let saved = true;
    for (const entry of [...entries.current]) saved = ((await entry.save()?.()) ?? false) && saved;
    setSaving(false);
    // Refused: the reason is shown by the form, which keeps the text.
    if (saved) leave();
    else stay();
  }

  return (
    <UnsavedContext.Provider value={state}>
      {children}
      <Dialog
        title={t("unsaved.title")}
        description={t("unsaved.text")}
        open={blocked || pending !== null}
        onOpenChange={(open) => !open && !saving && stay()}
        footer={
          <>
            <Button variant="ghost" disabled={saving} onClick={stay}>
              {t("unsaved.stay")}
            </Button>
            <Button variant="secondary" disabled={saving} onClick={leave}>
              {t("unsaved.leave")}
            </Button>
            {canSave && (
              <Button loading={saving} onClick={() => void saveAndLeave()}>
                {t("actions.save")}
              </Button>
            )}
          </>
        }
      />
    </UnsavedContext.Provider>
  );
}
