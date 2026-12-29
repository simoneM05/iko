import type { RefObject } from "react";
import type { ComposerInputHandle } from "../../components/application/ai-chat/ai-chat-composer";
import { focusComposerWhenVisible } from "./focus-composer";

const CUE_MS = 700;

/** A ring that fades out: nothing moves, so reduced motion keeps it. */
function cue(element: Element | null | undefined): void {
  element?.animate?.(
    [{ boxShadow: "inset 0 0 0 2px var(--ring)" }, { boxShadow: "inset 0 0 0 2px transparent" }],
    { duration: CUE_MS, easing: "ease-in" },
  );
}

/** On a touch screen the focus brings up the keyboard, over the chat to read. */
const touchOnly = () => globalThis.matchMedia?.("(pointer: coarse)")?.matches === true;

/** The user chose a chat: the cursor goes to its composer, also from another
 *  field (the terminal, the composer of another pane). */
export function focusChosenChat(ref: RefObject<ComposerInputHandle | null>): void {
  if (touchOnly()) return;
  const focused = document.activeElement;
  if (focused instanceof HTMLElement) focused.blur();
  focusComposerWhenVisible(ref);
}

/**
 * The answer to "New conversation": the cursor goes to the composer, even from
 * another field (the terminal). When the project already had an unused one,
 * nothing else on screen would change (#71): the composer and the
 * conversation's row (`threadId`) light up for a moment.
 */
export function showNewChat(ref: RefObject<ComposerInputHandle | null>, threadId: string | null): void {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && !focused.closest("[data-composer]")) focused.blur();
  focusComposerWhenVisible(ref);
  if (threadId === null) return;
  // One frame: the conversation may just have come back on screen.
  requestAnimationFrame(() => {
    const row = document.querySelector(`[data-thread-id="${CSS.escape(threadId)}"]`);
    row?.scrollIntoView?.({ block: "nearest" });
    cue(row);
    const composers = [...document.querySelectorAll("[data-composer]")];
    cue(composers.find((c) => c.contains(document.activeElement)) ?? composers[0]);
  });
}
