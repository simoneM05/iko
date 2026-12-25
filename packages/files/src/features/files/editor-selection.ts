import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorView, ViewUpdate } from "@codemirror/view";

export type SelectionBox = Pick<DOMRect, "left" | "top" | "bottom">;

/** Where the selection is on screen, cut to the visible part of the editor;
 *  null when it is empty or scrolled out of sight. */
function selectionBox(view: EditorView): SelectionBox | null {
  const { from, to, empty } = view.state.selection.main;
  if (empty || to < view.viewport.from || from > view.viewport.to) return null;
  const frame = view.scrollDOM.getBoundingClientRect();
  const start = view.coordsAtPos(from);
  const end = view.coordsAtPos(to);
  if ((end && end.bottom < frame.top) || (start && start.top > frame.bottom)) return null;
  return {
    left: Math.max(start?.left ?? frame.left, frame.left),
    top: Math.max(start?.top ?? frame.top, frame.top),
    bottom: Math.min(end?.bottom ?? frame.bottom, frame.bottom),
  };
}

/** The place for a bar over what the user selected in an editor, once the
 *  gesture is over. A selection made by the app (going to a line, the find
 *  card) has none, and typing or leaving the editor takes it away. */
export function useEditorSelectionBox(view: EditorView | null, enabled: boolean) {
  const [box, setBox] = useState<SelectionBox | null>(null);
  const pressed = useRef(false);
  const frame = useRef(0);
  const clear = useCallback(() => {
    cancelAnimationFrame(frame.current);
    setBox(null);
  }, []);
  const place = useCallback((target: EditorView) => {
    cancelAnimationFrame(frame.current);
    // The editor cannot be measured while it updates.
    frame.current = requestAnimationFrame(() => setBox(target.dom.isConnected ? selectionBox(target) : null));
  }, []);

  const onUpdate = useCallback((update: ViewUpdate) => {
    const left = update.focusChanged && !update.view.hasFocus;
    if (!left && !update.selectionSet && !update.docChanged) return;
    const byUser = update.transactions.some((tr) => tr.isUserEvent("select") && !tr.isUserEvent("select.search"));
    if (byUser && !left && !pressed.current && !update.state.selection.main.empty) place(update.view);
    else clear();
  }, [clear, place]);

  useEffect(() => {
    if (!view || !enabled) return;
    const onDown = () => {
      pressed.current = true;
      clear();
    };
    const onUp = () => {
      if (!pressed.current) return;
      pressed.current = false;
      place(view);
    };
    const onScroll = () => setBox((current) => current && selectionBox(view));
    view.dom.addEventListener("pointerdown", onDown);
    view.scrollDOM.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
    return () => {
      view.dom.removeEventListener("pointerdown", onDown);
      view.scrollDOM.removeEventListener("scroll", onScroll);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onUp);
      pressed.current = false;
      clear();
    };
  }, [view, enabled, clear, place]);

  return { box: enabled ? box : null, clear, onUpdate };
}
