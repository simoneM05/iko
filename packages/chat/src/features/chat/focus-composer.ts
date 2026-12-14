import type { RefObject } from "react";
import type { ComposerInputHandle } from "../../components/application/ai-chat/ai-chat-composer";

/** Focus is on any input-like control (our own composer or wherever the user
 *  clicked). */
function focusIsInField(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.matches("input, textarea, select")) return true;
  // Read the DOM attribute rather than `isContentEditable`: the attribute is the
  // same fact in the browser and in the WebView (a contenteditable=false chip
  // keeps walking up to the composer itself).
  return element.closest("[contenteditable='true']") !== null;
}

/**
 * Whether the current focus counts as "in place": an input-like control that is
 * not inside a hidden surface (Surface toggles with `.invisible`). A stale focus
 * in a hidden surface (e.g. a file editor that was just covered) is neither the
 * result we want nor a sign of user intent, so it is no reason to "not steal focus".
 */
function fieldHasFocus(): boolean {
  const active = document.activeElement;
  if (!focusIsInField(active)) return false;
  return (active as HTMLElement).closest(".invisible") === null;
}

/**
 * Focus the input box after switching back to the chat center surface.
 *
 * Why not just `focus()`: the center surface switches with `invisible`
 * (visibility:hidden, see ChatCenterPane's Surface), so on **the frame** that
 * switches back to chat from the plugin center / files the input box is still
 * in the hidden surface. The browser silently ignores focus() on hidden
 * elements, and the user sees "it jumped there but I have to click to get a caret".
 *
 * So wait for this commit to land (rAF) before focusing, and retry within a
 * time window: on the new-session path the composer still has to mount / rebind
 * its handle, which measured ~250ms before it is focusable (the fixture
 * tests/browser/creator-jump.html records the frame-by-frame measurement). One
 * check per frame within the window is cheap, and it stops as soon as focus is on
 * a **visible** input box: it neither keeps stealing focus nor grabs back an
 * input the user clicked into themselves.
 */
export function focusComposerWhenVisible(
  ref: RefObject<ComposerInputHandle | null>,
  timeoutMs = 400,
): void {
  const deadline = performance.now() + timeoutMs;
  const tryFocus = () => {
    requestAnimationFrame(() => {
      if (!fieldHasFocus()) ref.current?.focus();
      if (fieldHasFocus()) return;
      if (performance.now() < deadline) tryFocus();
    });
  };
  tryFocus();
}
