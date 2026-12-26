import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

/** Pointer travel that turns a press into a drag. */
const DRAG_THRESHOLD = 6;

/** `keys` with `key` moved to the place of `over`. */
export function moveKey<K extends string>(keys: K[], key: K, over: K): K[] {
  const from = keys.indexOf(key);
  const to = keys.indexOf(over);
  if (from < 0 || to < 0 || from === to) return keys;
  const next = keys.filter((entry) => entry !== key);
  next.splice(to, 0, key);
  return next;
}

/** `all` with the members of `group` in their new order, on the places they
 *  already had: the others do not move. */
export function placeGroup<K extends string>(all: K[], group: K[]): K[] {
  const members = new Set(group);
  const next = group.filter((key) => all.includes(key))[Symbol.iterator]();
  return all.map((key) => (members.has(key) ? (next.next().value as K) : key));
}

/**
 * Puts a group of tiles in the user's order: dragged with the pointer, or
 * moved with Alt + arrows. The pointer decides, not the browser's own drag
 * and drop, which the desktop window keeps for files. A finger scrolls.
 */
export function useDragOrder<K extends string>(keys: K[], onReorder: (keys: K[]) => void) {
  /** Order shown while one is dragged; null = the one of `keys`. */
  const [draft, setDraft] = useState<{ held: K; order: K[] } | null>(null);
  /** Ends the drag in progress, when the page goes away under it. */
  const stopDrag = useRef<(() => void) | null>(null);
  /** The click that ends a drag must not open the tile. */
  const dragged = useRef(false);
  useEffect(() => () => stopDrag.current?.(), []);

  const onPointerDown = (event: PointerEvent, key: K) => {
    if (event.button !== 0 || event.pointerType === "touch" || keys.length < 2) return;
    const start = { x: event.clientX, y: event.clientY };
    let order: K[] | null = null;
    // On the window: moving a tile in the list would drop a pointer capture.
    const onMove = (move: globalThis.PointerEvent) => {
      if (!order) {
        if (Math.hypot(move.clientX - start.x, move.clientY - start.y) < DRAG_THRESHOLD) return;
        order = keys;
        dragged.current = true;
        setDraft({ held: key, order });
      }
      const over = document
        .elementFromPoint(move.clientX, move.clientY)
        ?.closest<HTMLElement>("[data-order-key]")?.dataset.orderKey as K | undefined;
      if (!over || over === key || !keys.includes(over)) return;
      order = moveKey(order, key, over);
      setDraft({ held: key, order });
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", stop);
      stopDrag.current = null;
      setDraft(null);
      // The click of this release comes right after; a later one is a real one.
      window.setTimeout(() => {
        dragged.current = false;
      }, 0);
    };
    const onUp = () => {
      const next = order;
      stop();
      if (next && next.join() !== keys.join()) onReorder(next);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", stop);
    stopDrag.current = stop;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>, key: K) => {
    if (!event.altKey) return;
    const step = ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 0;
    const over = step === 0 ? undefined : keys[keys.indexOf(key) + step];
    if (step === 0) return;
    event.preventDefault();
    if (!over) return;
    const { currentTarget } = event;
    onReorder(moveKey(keys, key, over));
    // Moving it in the page took its focus away.
    window.setTimeout(() => currentTarget.focus(), 0);
  };

  return {
    order: draft?.order ?? keys,
    held: draft?.held ?? null,
    /** Wraps the click of a tile: the one that ends a drag does nothing. */
    unlessDragged: (open: () => void) => () => {
      if (!dragged.current) open();
    },
    bind: (key: K) => ({
      "data-order-key": key,
      onPointerDown: (event: PointerEvent) => onPointerDown(event, key),
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => onKeyDown(event, key),
    }),
  };
}
