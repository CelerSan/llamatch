/** Keyboard shortcuts of the whole interface (shown by Ctrl + /). `label`: a key of
 * layout:shortcuts; keys named in layout:keys (shift, escape, enter) are translated. */
export const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ["Ctrl", "shift", "O"], label: "new_conversation" },
  { keys: ["Ctrl", "K"], label: "search" },
  { keys: ["escape"], label: "stop" },
  { keys: ["Ctrl", "/"], label: "help" },
  { keys: ["enter"], label: "send" },
  { keys: ["shift", "enter"], label: "new_line" },
];

type Handlers = { newConversation: () => void; search: () => void; help: () => void };

/** Runs the global shortcut matching a key press (Ctrl, or Cmd on a Mac). Returns whether it
 * was one. */
export function handleShortcut(event: KeyboardEvent, handlers: Handlers): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return false;
  const key = event.key.toLowerCase();
  let action: (() => void) | null = null;
  if (event.shiftKey && key === "o") action = handlers.newConversation;
  else if (!event.shiftKey && key === "k") action = handlers.search;
  else if (key === "/" || event.code === "Slash") action = handlers.help;
  if (!action) return false;
  event.preventDefault();
  action();
  return true;
}
