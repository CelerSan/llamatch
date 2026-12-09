/** Width of the artifact panel (step 35), remembered in this browser only. */
const KEY = "llamatch.artifactPanelWidth";
export const PANEL_MIN = 320;
export const PANEL_DEFAULT = 560;

/** Between PANEL_MIN and 75 % of the window. */
export function clampWidth(width: number, windowWidth: number) {
  return Math.round(Math.min(Math.max(width, PANEL_MIN), Math.max(PANEL_MIN, windowWidth * 0.75)));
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
