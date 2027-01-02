import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { kx } from "@thock/ui/kit/primitives";
import { PAGE_WIDTH, type ShellView } from "../shell-view";
import { EDGE } from "../pane/panel-places";

export const STRIP = 48;
export const COLUMN = 300;
/** The window's buttons, in the corner a page must leave free. */
const CORNER = 96;

function useWindowWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const read = () => setWidth(window.innerWidth);
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  return width;
}

/** How wide the panel is: the strip alone, with its column, or with a page. */
export function panelWidth(view: ShellView, { collapsed, win, corner }: { collapsed: boolean; win: number; corner: boolean }): number {
  const page = PAGE_WIDTH[view];
  const room = win - 2 * EDGE;
  if (page) return Math.min(page, room - (corner && win >= 760 ? CORNER : 0));
  return collapsed ? STRIP : Math.min(STRIP + COLUMN, room);
}

/**
 * The panel on the left, floating over the window's background: the strip,
 * then the chats, Git, the artifacts, or a page for which it grows over the
 * conversation. Its place in the layout is the one it has without a page, so
 * the conversation is not laid out again; what it holds has its final width
 * from the start, and only the edge moves.
 * In a narrow window it has no place: it slides in from the left (`shown`).
 */
export function LeftPanel({ view, collapsed, narrow, shown, corner, strip, onBack, onHide, children }: {
  view: ShellView;
  collapsed: boolean;
  narrow: boolean;
  shown: boolean;
  /** The window's buttons are drawn in the top right corner. */
  corner: boolean;
  strip: ReactNode;
  /** From a page back to the chats. */
  onBack: () => void;
  /** Closes it in a narrow window. */
  onHide: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const win = useWindowWidth();
  const box = useRef<HTMLElement>(null);
  const page = PAGE_WIDTH[view] !== undefined;
  const folded = collapsed && !narrow && !page;
  const width = panelWidth(view, { collapsed: folded, win, corner });
  const column = page ? width - STRIP : Math.min(COLUMN, win - 2 * EDGE - STRIP);
  const away = narrow && !shown;

  // The keyboard goes where the user is looking; Esc then works at once.
  useEffect(() => {
    if (page || (narrow && shown)) box.current?.focus({ preventScroll: true });
  }, [view, page, narrow, shown]);

  const covers = page || (narrow && shown);
  const back = useRef({ onBack, onHide });
  back.current = { onBack, onHide };
  useEffect(() => {
    if (!covers) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const focused = document.activeElement;
      // A menu, a dialog or a panel of its own closes by itself.
      if (focused && focused !== document.body && !box.current?.contains(focused)) return;
      event.preventDefault();
      if (page) back.current.onBack();
      else back.current.onHide();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [covers, page]);

  return (
    <>
      {narrow && (
        <div
          aria-hidden
          data-panel-scrim
          onClick={onHide}
          className={kx("fixed inset-0 z-40 bg-(--k-overlay) transition-[opacity,visibility] duration-(--k-dur-slow)", away && "invisible opacity-0")}
        />
      )}
      <div style={{ width: narrow ? 0 : EDGE + (collapsed ? STRIP : STRIP + COLUMN) }} className="shrink-0">
        <section
          ref={box}
          // A click in the column must not take the keyboard from the composer.
          tabIndex={page || narrow ? -1 : undefined}
          data-left-panel={view}
          {...(narrow && { role: "dialog", "aria-modal": shown || undefined, "aria-label": t("shell.projects") })}
          style={{ width, left: EDGE, top: EDGE, bottom: EDGE }}
          onPointerLeave={() => {
            // Only a chat on its way to a pane draws the drop hints.
            if (narrow && shown && document.querySelector("[data-split-drop-hint]")) onHide();
          }}
          className={kx(
            "fixed flex overflow-hidden rounded-[18px] bg-panel shadow-(--k-shadow-panel) outline-none transition-[width,translate,visibility] duration-[420ms] ease-(--k-ease-glide) motion-reduce:transition-none",
            narrow || page ? "z-40" : "z-30",
            away && "invisible -translate-x-[calc(100%+16px)]",
          )}
        >
          {strip}
          <div className="relative min-w-0 flex-1 overflow-hidden border-l border-line-subtle">
            <div
              key={page ? view : view === "artifacts" || view === "git" ? view : "chats"}
              style={{ width: column }}
              className={kx("k-fade absolute inset-y-0 left-0 transition-[visibility] duration-[420ms]", folded && "invisible")}
            >
              {children}
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
