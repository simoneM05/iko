/**
 * The open tile. It starts from the edges of the tile that was pressed and
 * grows over its neighbours; closing goes back into it. Esc, the X and a press
 * outside close it, and the focus returns to the tile.
 */
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Dialog, DialogContent } from "../../../shadcn/dialog";
import { cn } from "../../../shadcn/utils";
import { LIT } from "./page-kit";

const GAP = 10;
const EDGE = 16;
const FULL = "inset(-90px -90px -90px -90px round 22px)";

const tileOf = (id: string) => [...document.querySelectorAll<HTMLElement>("[data-tile]")].find((tile) => tile.dataset.tile === id) ?? null;
const still = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The tile's edges, as a cut of the card. */
function cutTo(tile: HTMLElement | null, card: HTMLElement): string {
  if (!tile) return "inset(20% round 18px)";
  const a = tile.getBoundingClientRect();
  const b = card.getBoundingClientRect();
  return `inset(${a.top - b.top}px ${b.right - a.right}px ${b.bottom - a.bottom}px ${a.left - b.left}px round 18px)`;
}

function place(tile: HTMLElement | null, card: HTMLElement, wanted?: number) {
  if (!tile) return;
  const a = tile.getBoundingClientRect();
  // A small icon opens over its whole tray, a tile over its own row.
  const mini = tile.dataset.mini !== undefined;
  const row = ((mini ? tile.closest("[data-tray]") : null) ?? tile.parentElement ?? tile).getBoundingClientRect();
  const width = Math.min(wanted ?? (mini ? 400 : Math.max(a.width * 2 + GAP, 380)), row.width);
  card.style.width = `${width}px`;
  const height = card.offsetHeight;
  card.style.left = `${Math.max(row.left, Math.min(a.left, row.right - width))}px`;
  card.style.top = `${Math.max(EDGE, Math.min(a.top, window.innerHeight - height - EDGE))}px`;
}

export function GrowingCard({ tileId, label, lit, style, view, width, onClosed, children }: {
  tileId: string;
  label: string;
  lit: boolean;
  style: CSSProperties;
  /** Changes when the card shows something of another height. */
  view: string;
  /** Wanted width; two tiles by default. Never wider than the tile's row. */
  width?: number;
  onClosed: () => void;
  children: (close: (then?: () => void) => void) => ReactNode;
}) {
  // State, not a ref: the dialog reaches the page after the first effects ran.
  const [card, setCard] = useState<HTMLDivElement | null>(null);
  const closing = useRef(false);

  useLayoutEffect(() => {
    if (!card) return;
    const fit = () => place(tileOf(tileId), card, width);
    fit();
    window.addEventListener("resize", fit);
    const watcher = new ResizeObserver(fit);
    watcher.observe(card);
    return () => {
      window.removeEventListener("resize", fit);
      watcher.disconnect();
    };
  }, [card, tileId, view, width]);

  useLayoutEffect(() => {
    if (!card || still() || !card.animate) return;
    card.animate([{ clipPath: cutTo(tileOf(tileId), card) }, { clipPath: FULL }], { duration: 340, easing: "cubic-bezier(.2,.9,.25,1)" });
  }, [card, tileId]);

  const close = useCallback((then?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    const end = () => {
      onClosed();
      then?.();
    };
    if (!card || still() || !card.animate) return end();
    const back = card.animate([{ clipPath: FULL }, { clipPath: cutTo(tileOf(tileId), card) }], { duration: 220, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" });
    back.onfinish = end;
    back.oncancel = end;
  }, [card, onClosed, tileId]);

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent
        ref={setCard}
        aria-label={label}
        aria-describedby={undefined}
        showCloseButton={false}
        overlayClassName="block bg-sheet/62"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
        }}
        style={{ ...style, animation: "none" }}
        className={cn(
          "fixed flex max-h-[min(620px,calc(100vh-32px))] max-w-none flex-col gap-0 overflow-hidden rounded-[22px] border-0 bg-popover p-0 shadow-xl ring-1 ring-border transition-colors duration-200 sm:max-w-none dark:bg-[oklch(0.185_0_0)]",
          lit && LIT,
        )}
      >
        {children(close)}
      </DialogContent>
    </Dialog>
  );
}
