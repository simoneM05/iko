/**
 * Global keydown dispatcher (ported from the old desktop-cc-gui).
 *
 * Module-level singleton: every shortcut consumer shares one window keydown listener. Handlers run
 * in registration order; once any handler calls preventDefault, later handlers are skipped (soft
 * priority). Editable-area protection is not handled at this layer; each consuming hook checks
 * isEditableShortcutTarget itself. The listener is removed automatically when no handlers remain.
 */

type KeyHandler = (event: KeyboardEvent) => void;

const handlers = new Set<KeyHandler>();
let installed = false;

function rootHandler(event: KeyboardEvent) {
  // Not every "keydown" carries a keystroke: when a datalist / autofill
  // suggestion is accepted, Chromium dispatches a bare Event("keydown") on the
  // field before writing the value (WebFormControlElement::SetAutofillValue,
  // reached from AutofillAgent::AcceptDataListSuggestion). It has no `key` and
  // no modifiers, so no shortcut can match it, and handlers that normalize
  // `event.key` would throw on undefined — taking the whole app down through
  // the global error handler. The DOM type says `string`; the runtime does not.
  if (typeof event.key !== "string") {
    return;
  }
  for (const handler of Array.from(handlers)) {
    if (event.defaultPrevented) {
      return;
    }
    handler(event);
  }
}

function ensureInstalled() {
  if (installed) return;
  if (typeof window === "undefined") return;
  window.addEventListener("keydown", rootHandler);
  installed = true;
}

function uninstallIfEmpty() {
  if (!installed) return;
  if (handlers.size > 0) return;
  if (typeof window === "undefined") return;
  window.removeEventListener("keydown", rootHandler);
  installed = false;
}

export function registerKeydownHandler(handler: KeyHandler): () => void {
  handlers.add(handler);
  ensureInstalled();
  return () => {
    handlers.delete(handler);
    uninstallIfEmpty();
  };
}
