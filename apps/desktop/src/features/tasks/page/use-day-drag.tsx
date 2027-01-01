import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Task } from "@thock/ipc/tasks";
import { pointerDrag, type DragPoint } from "@thock/ui/kit/pointer-drag";
import type { Place } from "./groups";

/** Dragging a task from one day to another. A group takes a drop with
 *  `data-task-place`; the done ones are a place of their own inside Today. The
 *  keyboard has the Day row of the dialog. */
export function useDayDrag(onDrop: (task: Task, place: Place) => void): {
  held: number | null;
  over: Place | null;
  onPointerDown: (event: PointerEvent, task: Task) => void;
  layer: ReactNode;
} {
  const [held, setHeld] = useState<Task | null>(null);
  const [over, setOver] = useState<Place | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const at = useRef<DragPoint>({ x: 0, y: 0 });
  const cancel = useRef<(() => void) | null>(null);
  const drop = useRef(onDrop);
  useEffect(() => {
    drop.current = onDrop;
  });
  useEffect(() => () => cancel.current?.(), []);

  const follow = () => {
    if (ghost.current) ghost.current.style.transform = `translate(${at.current.x + 10}px, ${at.current.y + 8}px)`;
  };
  // Its first place, once it is drawn.
  useEffect(follow, [held]);

  const onPointerDown = useCallback((event: PointerEvent, task: Task) => {
    if (event.button !== 0 || event.pointerType === "touch") return;
    const placeAt = ({ x, y }: DragPoint): Place | null => {
      const place = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-task-place]")?.dataset.taskPlace;
      if (place === "done") return task.doneAt === null ? "today" : null;
      return (place as Place | undefined) ?? null;
    };
    cancel.current?.();
    cancel.current = pointerDrag(event, {
      cursor: "grabbing",
      onStart: () => setHeld(task),
      onMove: (point) => {
        at.current = point;
        follow();
        setOver(placeAt(point));
      },
      onDrop: (point) => {
        const place = placeAt(point);
        if (place) drop.current(task, place);
      },
      onEnd: () => {
        cancel.current = null;
        setHeld(null);
        setOver(null);
      },
    });
  }, []);

  return {
    held: held?.id ?? null,
    over,
    onPointerDown,
    layer:
      held &&
      createPortal(
        <div
          ref={ghost}
          aria-hidden
          className="pointer-events-none fixed top-0 left-0 z-130 max-w-[300px] truncate rounded-xl border bg-popover px-3.5 py-2 text-[14px] leading-5 text-popover-foreground shadow-lg"
        >
          {held.text}
        </div>,
        document.body,
      ),
  };
}
