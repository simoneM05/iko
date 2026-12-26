/**
 * Messages that reach the agent while it works, as in Claude Code: the one
 * waiting in the queue is handed to the running turn, which reads it as soon as
 * the tool call it is on ends. Nothing is stopped.
 */

/** Engines whose running turn takes a message (`steer_session`). */
export const canSteer = (engine: string): boolean => engine === "claude";

/** Keys of the shortcut, as Kbd draws them. Two strokes, so it is not a row of
 *  the shortcuts table, which holds single ones. */
export const STEER_KEYS = "Ctrl X S";

const ARMED_MS = 1500;
const MODIFIERS = new Set(["Control", "Shift", "Alt", "Meta"]);

/** Ctrl X also cuts, and means something else in an editor or a terminal: the
 *  first stroke counts only in the composer, or outside any field, with nothing
 *  selected. */
function startsHere(event: KeyboardEvent): boolean {
  if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return false;
  if (event.key.toLowerCase() !== "x") return false;
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) return false;
  const target = event.target instanceof HTMLElement ? event.target : null;
  return !target?.closest("input, textarea, [contenteditable]:not([contenteditable='false'])")
    || target.closest(".composer-editable") !== null;
}

/** Listen for Ctrl X then S (Ctrl held or not). `ready` says whether a message
 *  waits: with none, no key is touched. Returns the cleanup. */
export function listenSteerKeys(ready: () => boolean, run: () => void): () => void {
  let armedAt = 0;
  const onKey = (event: KeyboardEvent) => {
    if (typeof event.key !== "string" || MODIFIERS.has(event.key)) return;
    const armed = armedAt > 0 && Date.now() - armedAt < ARMED_MS;
    armedAt = 0;
    if (armed && event.key.toLowerCase() === "s" && !event.altKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) run();
      return;
    }
    if (startsHere(event) && ready()) {
      event.preventDefault();
      armedAt = Date.now();
    }
  };
  // Before the field and the other shortcuts: the S must not be typed, nor
  // Ctrl S save a file.
  window.addEventListener("keydown", onKey, true);
  return () => window.removeEventListener("keydown", onKey, true);
}
