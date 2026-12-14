import type { RefObject } from "react";
import type { ComposerInputHandle } from "../../../components/application/ai-chat/ai-chat-composer";
import { useSplitStore } from "./store";
import { SOLO_PANE_ID } from "./tree";
import { bindComposerFocus } from "@thock/workbench/session";
import { focusComposerWhenVisible } from "../focus-composer";

/**
 * Registry of per-pane composer handles.
 *
 * When split, several composers are mounted at once: entry points like the sidebar's "focus the composer after switching session" and the file tree's "+" insert
 * @path must land in **the currently focused pane**, not in a generic "active session"
 * (the focused pane may be empty; then there is no composer and doing nothing is correct).
 */

const refs = new Map<string, RefObject<ComposerInputHandle | null>>();

export function registerPaneComposerRef(
  paneId: string,
  ref: RefObject<ComposerInputHandle | null>,
): () => void {
  refs.set(paneId, ref);
  return () => {
    if (refs.get(paneId) === ref) refs.delete(paneId);
  };
}

export function paneComposerHandle(paneId: string | null | undefined): ComposerInputHandle | null {
  if (!paneId) return null;
  return refs.get(paneId)?.current ?? null;
}

/** Composer handle of the focused pane (in single-pane mode, that pane; null for an empty pane). */
export function focusedComposerHandle(): ComposerInputHandle | null {
  const { root, focusedPaneId } = useSplitStore.getState();
  if (!root) return paneComposerHandle(SOLO_PANE_ID);
  return paneComposerHandle(focusedPaneId ?? SOLO_PANE_ID);
}

/**
 * Bridge for the global composer ref: callers still hold "one ref", reads resolve to the focused pane,
 * writes don't go through here (each pane holds its own ref).
 */
export const composerBridgeRef: RefObject<ComposerInputHandle | null> = {
  get current(): ComposerInputHandle | null {
    return focusedComposerHandle();
  },
};

export function useComposerBridge(): RefObject<ComposerInputHandle | null> {
  return composerBridgeRef;
}

// I domini sotto la chat (es. l'editor dei file) portano il fuoco sul
// compositore tramite @thock/workbench.
bindComposerFocus(() => focusComposerWhenVisible(composerBridgeRef));
