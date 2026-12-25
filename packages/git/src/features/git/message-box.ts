import { useLayoutEffect, type RefObject } from "react";

/** Lines a commit message shows before it scrolls inside its box. */
const MAX_LINES = 6;
const LINE_HEIGHT = 20;

const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
export const COMMIT_SHORTCUT = isMac ? "⌘ Enter" : "Ctrl Enter";

/** The box grows with its text from `minLines`, then scrolls. `content` changes
 *  whenever its height may; `chrome` is its vertical padding and border. */
export function useGrowingText(ref: RefObject<HTMLTextAreaElement>, content: string, minLines: number, chrome: number) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    const height = (lines: number) => lines * LINE_HEIGHT + chrome;
    el.style.height = `${Math.min(Math.max(el.scrollHeight, height(minLines)), height(MAX_LINES))}px`;
  }, [ref, content, minLines, chrome]);
}
