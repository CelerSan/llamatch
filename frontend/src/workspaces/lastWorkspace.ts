const KEY = "llamatch.last-workspace";

/** The last workspace used in this browser. */
export function loadLastWorkspace(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function saveLastWorkspace(id: string) {
  try {
    window.localStorage.setItem(KEY, id);
  } catch {
    // Storage unavailable: the choice is not remembered.
  }
}
