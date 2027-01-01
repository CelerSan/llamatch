/** Width of the artifact panel (step 35), remembered in this browser only. */
const KEY = "llamatch.artifactPanelWidth";
export const PANEL_MIN = 320;
export const PANEL_DEFAULT = 560;
/** Width of the tree of the conversation (w-80 in TreePanel), when it is open too. */
export const TREE_WIDTH = 320;

/** What the conversation always keeps beside the panel. */
export const CONVERSATION_MIN = 400;

/** Whether the panel and the conversation fit side by side in `room` pixels (the page without
 * the sidebar). Otherwise the panel covers the conversation. */
export function fitsBeside(room: number) {
  return room >= CONVERSATION_MIN + PANEL_MIN;
}

/** Between PANEL_MIN and what leaves CONVERSATION_MIN to the conversation. */
export function clampWidth(width: number, room: number) {
  return Math.round(Math.max(PANEL_MIN, Math.min(width, room - CONVERSATION_MIN)));
}

export function loadWidth(): number {
  try {
    const saved = Number(window.localStorage.getItem(KEY));
    return saved > 0 ? saved : PANEL_DEFAULT;
  } catch {
    return PANEL_DEFAULT;
  }
}

export function saveWidth(width: number) {
  try {
    window.localStorage.setItem(KEY, String(width));
  } catch {
    // private window or blocked storage: the width is simply not remembered
  }
}
