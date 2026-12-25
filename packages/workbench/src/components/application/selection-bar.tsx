import { useCallback, useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Icon } from "@thock/ui/kit/primitives";
import { errorText } from "@thock/ipc/errors";
import { passToAgent, type HandoffItem } from "../../handoff";
import { reportActionError } from "../../session";

const HEIGHT = 36;
const WIDTH = 210;

/**
 * The small bar over a selection: pass it to an agent, or copy it. `at` is the
 * box of the selection, in window coordinates; null = nothing selected.
 */
export function SelectionBar({ at, item, text, onDone }: {
  at: Pick<DOMRect, "left" | "top" | "bottom"> | null;
  /** Read on click: building it can be costly. */
  item: () => HandoffItem | null;
  text: () => string;
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  if (!at) return null;
  const above = at.top - HEIGHT - 6;
  const left = Math.max(8, Math.min(at.left, window.innerWidth - WIDTH - 8));
  const top = above >= 8 ? above : Math.min(at.bottom + 6, window.innerHeight - HEIGHT - 8);
  const button = "flex h-7 cursor-pointer items-center gap-1.5 rounded-[9px] px-2.5 text-[13px] whitespace-nowrap text-foreground outline-none hover:bg-(--k-glass-hover) focus-visible:ring-2 focus-visible:ring-ring/60";
  return createPortal(
    <div
      role="toolbar"
      aria-label={t("handoff.selection")}
      data-glass-keep
      style={{ left, top }}
      className="k-glass fixed z-[70] flex items-center gap-0.5 rounded-xl p-1"
      // Pressing a button must not take the selection away.
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
    >
      <button
        type="button"
        className={button}
        onClick={() => {
          const passed = item();
          if (passed) passToAgent(passed, { x: left, y: top });
          onDone?.();
        }}
      >
        <Icon name="mention" size="inline" />
        {t("handoff.pass")}
      </button>
      <button
        type="button"
        className={button}
        onClick={() => {
          void navigator.clipboard.writeText(text()).catch((error: unknown) => reportActionError(errorText(error)));
          onDone?.();
        }}
      >
        <Icon name="copy" size="inline" />
        {t("common.copy")}
      </button>
    </div>,
    document.body,
  );
}

export interface DomSelection {
  text: string;
  range: Range;
  box: DOMRect;
}

/** The text selected with the mouse or the keyboard inside `ref`, once the
 *  gesture is over. For ordinary DOM text; an editor reports its own. */
export function useDomSelection(ref: RefObject<HTMLElement | null>, enabled = true) {
  const [selected, setSelected] = useState<DomSelection | null>(null);
  const clear = useCallback(() => setSelected(null), []);
  useEffect(() => {
    if (!enabled) {
      setSelected(null);
      return;
    }
    const read = () => {
      const selection = window.getSelection();
      const host = ref.current;
      if (!selection || !host || selection.isCollapsed || selection.rangeCount === 0) return setSelected(null);
      const range = selection.getRangeAt(0);
      const text = selection.toString();
      if (!text.trim() || !host.contains(range.commonAncestorContainer)) return setSelected(null);
      setSelected({ text, range, box: range.getBoundingClientRect() });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelected(null);
      else if (event.shiftKey) read();
    };
    // The browser drops a selection just after the press that clears it.
    const onUp = () => requestAnimationFrame(read);
    const onScroll = () => setSelected(null);
    const host = ref.current;
    document.addEventListener("pointerup", onUp);
    document.addEventListener("keyup", onKey);
    host?.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("keyup", onKey);
      host?.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [ref, enabled]);
  return { selected, clear };
}
