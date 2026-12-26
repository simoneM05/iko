/**
 * Moves an element with the pointer until it is dropped on a place that takes
 * it (`data-project-drop`). Pointer events (kit/pointer-drag.ts): the desktop
 * window keeps the browser's own drag and drop for files. The element itself
 * follows the pointer, also while the page scrolls under it; Esc puts it back.
 */
import type { PointerEvent as ReactPointerEvent } from "react";
import { pointerDrag, type DragPoint } from "@thock/ui/kit/pointer-drag";

export const DROP_ATTR = "data-project-drop";
export const DROP_HOVER_ATTR = "data-drop-hover";
const EDGE = 56;
const STEP = 14;

function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let up = element.parentElement; up; up = up.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  }
  return null;
}

/** Starts a drag from a press; returns what cancels it. */
export function dragOnto(
  element: HTMLElement,
  event: ReactPointerEvent,
  { takes, onDrop }: { takes: (place: string) => boolean; onDrop: (place: string) => void },
): () => void {
  const from = { x: event.clientX, y: event.clientY };
  const scroller = scrollerOf(element);
  const top = scroller?.scrollTop ?? 0;
  let at: DragPoint = from;
  let place: Element | null = null;
  let frame = 0;

  const light = (next: Element | null) => {
    if (next === place) return;
    place?.removeAttribute(DROP_HOVER_ATTR);
    next?.setAttribute(DROP_HOVER_ATTR, "true");
    place = next;
  };
  const follow = () => {
    element.style.translate = `${at.x - from.x}px ${at.y - from.y + (scroller?.scrollTop ?? 0) - top}px`;
    const under = document.elementFromPoint(at.x, at.y)?.closest(`[${DROP_ATTR}]`) ?? null;
    light(under && takes(under.getAttribute(DROP_ATTR) ?? "") ? under : null);
  };
  const scroll = () => {
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      const by = at.y < box.top + EDGE ? -STEP : at.y > box.bottom - EDGE ? STEP : 0;
      if (by) scroller.scrollTop += by;
    }
    frame = requestAnimationFrame(scroll);
  };

  return pointerDrag(event, {
    cursor: "grabbing",
    onStart: () => {
      Object.assign(element.style, { pointerEvents: "none", zIndex: "20", opacity: "0.92", transition: "none" });
      scroller?.addEventListener("scroll", follow);
      frame = requestAnimationFrame(scroll);
    },
    onMove: (next) => {
      at = next;
      follow();
    },
    onDrop: () => {
      if (place) onDrop(place.getAttribute(DROP_ATTR) ?? "");
    },
    onEnd: () => {
      cancelAnimationFrame(frame);
      scroller?.removeEventListener("scroll", follow);
      light(null);
      Object.assign(element.style, { pointerEvents: "", zIndex: "", opacity: "", transition: "", translate: "" });
    },
  });
}

/** `ids` with `id` in the place of `over`. */
export function moveTo(ids: string[], id: string, over: string): string[] {
  const from = ids.indexOf(id);
  const to = ids.indexOf(over);
  if (from < 0 || to < 0 || from === to) return ids;
  const next = ids.filter((entry) => entry !== id);
  next.splice(to, 0, id);
  return next;
}
