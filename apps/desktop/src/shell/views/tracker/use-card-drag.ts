import { useEffect, useRef, useState, type PointerEvent } from "react";
import { pointerDrag, type DragPoint } from "@thock/ui/kit/pointer-drag";
import type { Status } from "./kind";

export interface CardDrag {
  number: number;
  /** The only column that takes it. */
  to: Status;
  over: boolean;
}

/** What moves with the pointer: the card as it is drawn, out of reach of
 *  the pointer, the keyboard and screen readers. */
function copyOf(card: HTMLElement) {
  const copy = card.cloneNode(true) as HTMLElement;
  for (const el of [copy, ...copy.querySelectorAll("*")]) for (const name of ["id", "title", "data-issue"]) el.removeAttribute(name);
  copy.setAttribute("inert", "");
  copy.setAttribute("aria-hidden", "true");
  Object.assign(copy.style, {
    position: "fixed",
    left: "0",
    top: "0",
    zIndex: "200",
    margin: "0",
    width: `${card.getBoundingClientRect().width}px`,
    pointerEvents: "none",
    listStyle: "none",
    boxShadow: "0 12px 28px -8px rgb(0 0 0 / 0.45)",
  });
  return copy;
}

const columnAt = ({ x, y }: DragPoint) => document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-column]")?.dataset.column;

/**
 * Dragging a card (`data-issue`) to another column (`data-column`). GitHub
 * only knows open and closed, so each card has one column that takes it
 * (`target`). Mouse and pen only: a finger scrolls. React renders when the
 * drag starts, ends and enters or leaves that column; the copy under the
 * pointer moves without it.
 */
export function useCardDrag(options: {
  enabled: boolean;
  target: (number: number) => Status | null;
  onDrop: (number: number) => void;
}) {
  const [drag, setDrag] = useState<CardDrag | null>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const onPointerDown = (e: PointerEvent) => {
    if (!options.enabled || e.button !== 0 || e.pointerType === "touch") return;
    const card = (e.target as Element).closest<HTMLElement>("[data-issue]");
    if (!card) return;
    const number = Number(card.dataset.issue);
    const to = options.target(number);
    if (!to) return;
    stop.current?.();
    const box = card.getBoundingClientRect();
    const held = { x: e.clientX - box.left, y: e.clientY - box.top };
    let copy: HTMLElement | null = null;
    let over = false;
    stop.current = pointerDrag(e, {
      cursor: "grabbing",
      onStart: () => {
        copy = copyOf(card);
        document.body.append(copy);
        setDrag({ number, to, over });
      },
      onMove: (at) => {
        if (copy) copy.style.transform = `translate(${Math.round(at.x - held.x)}px, ${Math.round(at.y - held.y)}px)`;
        const now = columnAt(at) === to;
        if (now === over) return;
        over = now;
        setDrag({ number, to, over });
      },
      onDrop: (at) => {
        if (latest.current.enabled && columnAt(at) === to) latest.current.onDrop(number);
      },
      onEnd: () => {
        copy?.remove();
        setDrag(null);
      },
    });
  };
  return { drag, onPointerDown };
}
