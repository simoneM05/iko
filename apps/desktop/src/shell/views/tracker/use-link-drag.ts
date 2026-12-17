import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { pointerDrag } from "@thock/ui/kit/pointer-drag";

/** A drop this close to an issue still counts as on it. */
const REACH = 12;
/** Near an edge of something that scrolls, it scrolls: faster when closer. */
const EDGE = 48;
const SPEED = 14;

const cardOf = (el: Element | null) => el?.closest<HTMLElement>("[data-map-issue]") ?? null;
const numberOf = (card: HTMLElement | null) => (card ? Number(card.dataset.mapIssue) : null);

function near(card: HTMLElement, x: number, y: number) {
  const r = card.getBoundingClientRect();
  return x >= r.left - REACH && x <= r.right + REACH && y >= r.top - REACH && y <= r.bottom + REACH;
}

const push = (at: number, start: number, end: number) => {
  if (at < start || at > end) return 0;
  if (at < start + EDGE) return -SPEED * (1 - (at - start) / EDGE);
  if (at > end - EDGE) return SPEED * (1 - (end - at) / EDGE);
  return 0;
};

/** One step of scrolling for everything around `el`; whether any moved. */
function scrollAround(el: Element | null, x: number, y: number): boolean {
  let moved = false;
  for (let at = el; at; at = at.parentElement) {
    const tall = at.scrollHeight > at.clientHeight;
    const wide = at.scrollWidth > at.clientWidth;
    if (!tall && !wide) continue;
    const look = getComputedStyle(at);
    const r = at.getBoundingClientRect();
    const before = [at.scrollLeft, at.scrollTop];
    if (tall && /auto|scroll/.test(look.overflowY)) at.scrollTop += push(y, r.top, r.bottom);
    if (wide && /auto|scroll/.test(look.overflowX)) at.scrollLeft += push(x, r.left, r.right);
    moved ||= before[0] !== at.scrollLeft || before[1] !== at.scrollTop;
  }
  return moved;
}

/** What moves with the pointer: the card itself, as it is drawn. */
function copyOf(card: HTMLElement) {
  const copy = card.cloneNode(true) as HTMLElement;
  for (const el of [copy, ...copy.querySelectorAll("*")]) {
    for (const name of ["id", "title", "data-map-issue", "data-issue", "data-faded", "data-dragged"]) el.removeAttribute(name);
  }
  copy.setAttribute("inert", "");
  copy.style.width = `${card.getBoundingClientRect().width}px`;
  copy.style.margin = "0";
  return copy;
}

export interface LinkDrop {
  from: number;
  to: number;
  x: number;
  y: number;
}

/**
 * Dragging one issue of the Map (`data-map-issue`) onto another
 * (`pointer-drag.ts`). Mouse and pen only, a finger scrolls.
 *
 * `ghost` holds two empty elements, filled here: a copy of the dragged card,
 * and what letting go would do. React renders when a drag starts and ends, not
 * while it moves: the ghost's place and text and the marks `data-dragged` and `data-drop` are written
 * straight to the page, once per frame.
 */
export function useLinkDrag(options: {
  enabled: boolean;
  /** What letting go over an issue does. */
  label: (from: number, over: number) => string;
  onDrop: (drop: LinkDrop) => void;
}) {
  const [dragging, setDragging] = useState<number | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const draw = useRef<(() => void) | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  // The ghost is on the page only now: put it in place before it is painted.
  useLayoutEffect(() => {
    if (dragging !== null) draw.current?.();
  }, [dragging]);

  const onPointerDown = (e: PointerEvent) => {
    if (!options.enabled || e.button !== 0 || e.pointerType === "touch") return;
    const source = cardOf(e.target as Element);
    const from = numberOf(source);
    if (!source || from === null) return;
    stop.current?.();
    const start = { x: e.clientX, y: e.clientY };
    const at = { ...start };
    let moving = false;
    let target: HTMLElement | null = null;
    let frame = 0;
    const box = source.getBoundingClientRect();
    // Held near its corner, so the copy does not cover what is under the pointer.
    const held = { x: Math.min(start.x - box.left, 28), y: Math.min(start.y - box.top, 12) };

    const aim = () => {
      const under = cardOf(document.elementFromPoint(at.x, at.y));
      const next = under ?? (target?.isConnected && near(target, at.x, at.y) ? target : null);
      const valid = next && numberOf(next) !== from ? next : null;
      if (valid === target) return;
      target?.removeAttribute("data-drop");
      valid?.setAttribute("data-drop", "");
      target = valid;
    };
    draw.current = () => {
      if (!moving) return;
      aim();
      if (!ghost.current) return;
      const [card, label] = ghost.current.children as unknown as [HTMLElement, HTMLElement];
      if (!card.firstChild) card.append(copyOf(source));
      ghost.current.style.transform = `translate(${Math.round(at.x - held.x)}px, ${Math.round(at.y - held.y)}px)`;
      const over = numberOf(target);
      label.hidden = over === null;
      const text = over === null ? "" : latest.current.label(from, over);
      if (label.textContent !== text) label.textContent = text;
    };
    const tick = () => {
      frame = 0;
      const scrolled = scrollAround(document.elementFromPoint(at.x, at.y), at.x, at.y);
      draw.current?.();
      if (scrolled) frame = requestAnimationFrame(tick);
    };
    stop.current = pointerDrag(e, {
      cursor: "grabbing",
      onStart: () => {
        moving = true;
        source.setAttribute("data-dragged", "");
        setDragging(from);
      },
      onMove: (point) => {
        const first = !frame && at.x === start.x && at.y === start.y;
        Object.assign(at, point);
        // At once the first time: the card must not seem stuck.
        if (first) draw.current?.();
        if (!frame) frame = requestAnimationFrame(tick);
      },
      onDrop: (point) => {
        Object.assign(at, point);
        aim();
        const to = numberOf(target);
        if (to !== null) latest.current.onDrop({ from, to, ...at });
      },
      onEnd: () => {
        moving = false;
        cancelAnimationFrame(frame);
        draw.current = null;
        source.removeAttribute("data-dragged");
        target?.removeAttribute("data-drop");
        setDragging(null);
      },
    });
  };
  return { dragging, ghost, onPointerDown };
}
