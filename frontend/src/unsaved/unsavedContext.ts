import { createContext, useContext, useEffect, useRef } from "react";

/** Saves what was typed. True once it is done. */
export type SaveChanges = () => Promise<boolean>;

/** Something typed on the page and not saved yet. */
export type UnsavedEntry = { /** Undefined: cannot be saved as it is. */ save: () => SaveChanges | undefined };

export interface UnsavedState {
  /** Declares unsaved changes, until the function returned is called. */
  register: (entry: UnsavedEntry) => () => void;
  /** Runs `action`, which loses unsaved changes: at once if there are none, else after asking. */
  confirmLeave: (action: () => void) => void;
}

/** Without the provider (a component shown alone): nothing is asked. */
export const UnsavedContext = createContext<UnsavedState>({
  register: () => () => {},
  confirmLeave: (action) => action(),
});

/** While `dirty`, leaving the page asks first. `save` is undefined when it cannot be saved as it
 * is (e.g. an empty name). */
export function useUnsavedChanges(dirty: boolean, save: SaveChanges | undefined) {
  const { register } = useContext(UnsavedContext);
  const latest = useRef(save);
  useEffect(() => {
    latest.current = save;
  });
  useEffect(() => {
    if (dirty) return register({ save: () => latest.current });
  }, [dirty, register]);
}

/** For what loses changes without leaving the page (e.g. closing a panel). */
export const useConfirmLeave = () => useContext(UnsavedContext).confirmLeave;
