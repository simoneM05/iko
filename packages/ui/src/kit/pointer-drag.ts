/** Less than this is a click. */
const THRESHOLD = 5;

/** WebKitGTK only knows the prefixed property. */
function selectable(on: boolean) {
  for (const name of ["user-select", "-webkit-user-select"]) {
    if (on) document.body.style.removeProperty(name);
    else document.body.style.setProperty(name, "none");
  }
}

export interface DragPoint {
  x: number;
  y: number;
}

/**
 * Follows one press of the mouse or pen until it ends. Pointer events, not
 * HTML5 drag and drop: WebKit webviews do not deliver its drop. Esc, a lost
 * window focus or a cancelled pointer end it without a drop; a drag never ends
 * in a click. While it lasts, `<html data-drag={cursor}>` sets one cursor
 * (tokens.css). Returns a function that cancels it.
 */
export function pointerDrag(
  start: { clientX: number; clientY: number },
  handlers: {
    cursor: "grabbing" | "row" | "col" | "nwse" | "nesw";
    /** 0 for handles that do nothing on click. */
    threshold?: number;
    onStart?: () => void;
    onMove: (at: DragPoint) => void;
    onDrop: (at: DragPoint) => void;
    /** Always last, dropped or not; not called for a plain click. */
    onEnd?: () => void;
  },
): () => void {
  let moving = false;
  const point = (ev: PointerEvent): DragPoint => ({ x: ev.clientX, y: ev.clientY });
  const move = (ev: PointerEvent) => {
    if (!moving) {
      if (Math.hypot(ev.clientX - start.clientX, ev.clientY - start.clientY) < (handlers.threshold ?? THRESHOLD)) return;
      moving = true;
      selectable(false);
      window.getSelection()?.removeAllRanges();
      document.documentElement.setAttribute("data-drag", handlers.cursor);
      handlers.onStart?.();
    }
    handlers.onMove(point(ev));
  };
  const stop = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("blur", cancel);
    window.removeEventListener("keydown", key, true);
    if (!moving) return false;
    moving = false;
    selectable(true);
    document.documentElement.removeAttribute("data-drag");
    return true;
  };
  const cancel = () => {
    if (stop()) handlers.onEnd?.();
  };
  const up = (ev: PointerEvent) => {
    if (!stop()) return;
    const swallow = (click: MouseEvent) => {
      click.preventDefault();
      click.stopPropagation();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, true), 0);
    handlers.onDrop(point(ev));
    handlers.onEnd?.();
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape" || !moving) return;
    ev.preventDefault();
    ev.stopPropagation();
    cancel();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("blur", cancel);
  window.addEventListener("keydown", key, true);
  return cancel;
}
