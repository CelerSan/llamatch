/** How the user moves around: by pointing (mouse, finger), or with the keyboard. Typing does not
 * count: a phone's keyboard sends key events too. */
let pointing = false;

if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", () => (pointing = true), true);
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Tab" || event.key.startsWith("Arrow")) pointing = false;
    },
    true,
  );
}

/** The last move was made with a mouse or a finger. */
export const isPointing = () => pointing;
