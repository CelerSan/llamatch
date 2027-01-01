/** Messages being written, kept in this browser only until they are sent: changing page or
 * closing the tab does not lose them. One per conversation (or new conversation of a workspace)
 * and per account; all forgotten when the user logs out. The text only, not the files. */
const PREFIX = "llamatch.draft.";

/** `place`: the id of a conversation, or "new.<workspace id>". */
export const draftKey = (userId: number | string, place: string) => `${PREFIX}${userId}.${place}`;

export function loadDraft(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export function saveDraft(key: string, text: string) {
  try {
    if (text.trim()) window.localStorage.setItem(key, text);
    else window.localStorage.removeItem(key);
  } catch {
    // private window, or storage full or blocked: the draft is simply not kept
  }
}

/** Every draft, or those of one place (a deleted conversation). */
export function forgetDrafts(place?: string) {
  try {
    for (const key of Object.keys(window.localStorage))
      if (key.startsWith(PREFIX) && (!place || key.endsWith(`.${place}`)))
        window.localStorage.removeItem(key);
  } catch {
    // blocked storage: there is nothing in it
  }
}
