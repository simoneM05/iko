import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { pointerDrag, type DragPoint } from "@thock/ui/kit/pointer-drag";
import type { DragAside } from "@thock/chat/features/chat/split/drag";
import { gapAt, type Span } from "./reorder-model";

/** Putting projects and chats in the user's order: dragged with the mouse, or
 *  moved with Alt+Up and Alt+Down. A row moves among those of its own list
 *  (`data-order-list`): the pinned and the others are two lists. */

export interface OrderItem {
  list: string;
  key: string;
  /** Its name, for a screen reader. */
  label: string;
  /** Puts the row before the one at `index` of `others`, the rows in sight
   *  without it; `others.length` = after the last. Whether it moved. */
  place: (key: string, others: string[], index: number) => boolean;
}

export interface Reorder {
  /** The row being dragged. */
  held: string | null;
  /** The part of a drag that happens in the list, for a row that can also go
   *  elsewhere (a chat, onto the tabs). */
  aside: (item: OrderItem) => DragAside;
  /** A whole drag, for a row that only moves in the list. */
  onPointerDown: (event: PointerEvent, item: OrderItem) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>, item: OrderItem) => void;
}

export const orderAttributes = (item: OrderItem) => ({ "data-order-list": item.list, "data-order-key": item.key });

/** Pointer this near the top or the bottom of the list: it scrolls. */
const EDGE = 32;
const STEP = 8;

function rowsOf(scroller: HTMLElement, list: string): HTMLElement[] {
  return [...scroller.querySelectorAll<HTMLElement>("[data-order-list]")].filter((row) => row.dataset.orderList === list && !row.closest("[inert]"));
}

const keyOf = (row: HTMLElement) => row.dataset.orderKey!;

interface Bar {
  left: number;
  top: number;
  width: number;
}

export function useReorder(scroller: RefObject<HTMLElement | null>): { reorder: Reorder; layer: ReactNode } {
  const { t } = useTranslation();
  const [held, setHeld] = useState<string | null>(null);
  const [bar, setBar] = useState<Bar | null>(null);
  const [said, setSaid] = useState("");
  /** Ends what is in progress when the sidebar goes away under it. */
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const aside = useCallback(
    (item: OrderItem): DragAside => {
      let last: DragPoint | null = null;
      let frame = 0;
      const within = (at: DragPoint) => {
        const box = scroller.current?.getBoundingClientRect();
        return box != null && at.x >= box.left && at.x <= box.right && at.y >= box.top - EDGE && at.y <= box.bottom + EDGE;
      };
      /** Where a release would put it; null = where it already is, or too far from its list. */
      const target = (at: DragPoint) => {
        if (!scroller.current || !within(at)) return null;
        const rows = rowsOf(scroller.current, item.list);
        const boxes = rows.map((row) => row.getBoundingClientRect());
        const from = rows.findIndex((row) => keyOf(row) === item.key);
        const gap = gapAt(boxes.map((box): Span => ({ top: box.top, bottom: box.bottom })), from, at.y);
        if (!gap) return null;
        const { left, width } = boxes[0]!;
        return { others: rows.map(keyOf).filter((key) => key !== item.key), index: gap.index, bar: { left, width, top: gap.y } };
      };
      const show = () => setBar(last ? (target(last)?.bar ?? null) : null);
      const scroll = () => {
        frame = 0;
        const box = scroller.current?.getBoundingClientRect();
        if (!box || !last || !within(last)) return;
        const by = last.y < box.top + EDGE ? -STEP : last.y > box.bottom - EDGE ? STEP : 0;
        if (by === 0) return;
        scroller.current!.scrollTop += by;
        show();
        frame = requestAnimationFrame(scroll);
      };
      const end = () => {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        last = null;
        stop.current = null;
        setHeld(null);
        setBar(null);
      };
      return {
        onStart: () => {
          stop.current = end;
          setHeld(item.key);
        },
        onMove: (at) => {
          last = at;
          show();
          if (!frame) frame = requestAnimationFrame(scroll);
          return within(at);
        },
        onDrop: (at) => {
          const to = target(at);
          if (to) item.place(item.key, to.others, to.index);
          return within(at);
        },
        onEnd: end,
      };
    },
    [scroller],
  );

  const onPointerDown = useCallback(
    (event: PointerEvent, item: OrderItem) => {
      // A finger scrolls the list.
      if (event.button !== 0 || event.pointerType === "touch") return;
      const drag = aside(item);
      stop.current?.();
      const cancel = pointerDrag(event, {
        cursor: "grabbing",
        onStart: () => {
          drag.onStart();
          stop.current = cancel;
        },
        onMove: (at) => void drag.onMove(at),
        onDrop: (at) => void drag.onDrop(at),
        onEnd: drag.onEnd,
      });
      stop.current = cancel;
    },
    [aside],
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>, item: OrderItem) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
      if (step === 0 || !scroller.current) return;
      event.preventDefault();
      const keys = rowsOf(scroller.current, item.list).map(keyOf);
      const to = keys.indexOf(item.key) + step;
      if (to < 0 || to >= keys.length) return;
      const row = event.currentTarget;
      if (!item.place(item.key, keys.filter((key) => key !== item.key), to)) return;
      setSaid(t("shell.moved", { name: item.label, place: to + 1, count: keys.length }));
      // Moving it in the page took its focus away.
      window.setTimeout(() => {
        row.focus();
        row.scrollIntoView({ block: "nearest" });
      }, 0);
    },
    [scroller, t],
  );

  const reorder = useMemo(() => ({ held, aside, onPointerDown, onKeyDown }), [held, aside, onPointerDown, onKeyDown]);
  const layer = (
    <>
      <span aria-live="polite" className="sr-only">{said}</span>
      {bar &&
        createPortal(
          <div data-order-bar aria-hidden className="pointer-events-none fixed z-50 h-0.5 -translate-y-1/2 rounded-full bg-accent-solid" style={bar} />,
          document.body,
        )}
    </>
  );
  return { reorder, layer };
}
