import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { pointerDrag } from "@thock/ui/kit/pointer-drag";
import { kx } from "@thock/ui/kit/primitives";
import { fitRect, moveRect, resizeRect, usualRect, type Area, type Edge, type WindowRect } from "./window-rect";
import { placeWindow, useWindow } from "./window-state";

/** The sides first: the corners are over their ends. */
const EDGES: readonly (readonly [Edge, "col" | "row" | "nwse" | "nesw", string])[] = [
  ["left", "col", "inset-y-0 left-0 w-1.5 cursor-col-resize"],
  ["right", "col", "inset-y-0 right-0 w-1.5 cursor-col-resize"],
  ["top", "row", "inset-x-0 top-0 h-1.5 cursor-row-resize"],
  ["bottom", "row", "inset-x-0 bottom-0 h-1.5 cursor-row-resize"],
  ["top left", "nwse", "top-0 left-0 size-3 cursor-nwse-resize"],
  ["bottom right", "nwse", "right-0 bottom-0 size-4 cursor-nwse-resize"],
  ["top right", "nesw", "top-0 right-0 size-3 cursor-nesw-resize"],
  ["bottom left", "nesw", "bottom-0 left-0 size-4 cursor-nesw-resize"],
];
/** The top of what is in the window: pressing on it moves the window. */
export const WINDOW_TOP = { "data-window-top": "" };

/** Floats over the area it is in, and never leaves it: moved from its top,
 *  made larger from its edges, as it was with a double click on the top. */
export function GitWindow({ side, children }: { side: "left" | "right"; children: ReactNode }) {
  const element = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<Area>({ width: 0, height: 0 });
  const chosen = useWindow((s) => s.rect);
  /** While it is dragged; kept only where it is left. */
  const [moving, setMoving] = useState<WindowRect | null>(null);
  const clear = useWindow((s) => s.clear);
  /** The pointer is on it, so it is what is being read. Not when it has just
   *  been made clear: the button is on it too, and nothing would be seen. */
  const [near, setNear] = useState(false);
  useEffect(() => setNear(false), [clear]);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  useLayoutEffect(() => {
    const around = element.current?.parentElement;
    if (!around) return;
    const measure = () => setArea({ width: around.clientWidth, height: around.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(around);
    return () => watch.disconnect();
  }, []);
  const rect = moving ?? (chosen ? fitRect(chosen, area) : usualRect(area, side));
  const drag = (event: PointerEvent, cursor: "grabbing" | (typeof EDGES)[number][1], change: (dx: number, dy: number) => WindowRect) => {
    if (event.button !== 0) return;
    const { clientX, clientY } = event;
    const at = ({ x, y }: { x: number; y: number }) => change(x - clientX, y - clientY);
    stop.current = pointerDrag(event, { cursor, onMove: (to) => setMoving(at(to)), onDrop: (to) => placeWindow(at(to)), onEnd: () => setMoving(null) });
  };
  const onTop = (target: EventTarget) => target instanceof Element && target.closest("[data-window-top]") !== null && !target.closest("button, a, input, .select-text");
  return (
    <div
      ref={element}
      data-git-float
      style={{ right: rect.right, top: rect.top, width: rect.width, height: rect.height }}
      onPointerEnter={() => setNear(true)}
      onPointerLeave={() => setNear(false)}
      onPointerDown={(event) => onTop(event.target) && drag(event, "grabbing", (dx, dy) => moveRect(rect, dx, dy, area))}
      onDoubleClick={(event) => onTop(event.target) && placeWindow(null)}
      className={kx(
        "k-enter pointer-events-auto absolute z-20 flex overflow-hidden rounded-[18px] bg-panel shadow-(--k-shadow-panel) transition-opacity duration-(--k-dur-base) has-[:focus-visible]:opacity-100",
        clear && !near && !moving && "opacity-75",
      )}
    >
      {children}
      {EDGES.map(([edge, cursor, place]) => (
        <span key={edge} aria-hidden data-edge={edge} className={kx("absolute z-30 touch-none", place)}
          onPointerDown={(event) => {
            event.stopPropagation();
            drag(event, cursor, (dx, dy) => resizeRect(rect, edge, dx, dy, area));
          }} />
      ))}
    </div>
  );
}
