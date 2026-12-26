import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { prefersReducedMotion } from "../components/use-scroll-follow";

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const GROW_MS = 380;
const EASE = "cubic-bezier(.2,.8,.2,1)";
/** Room left around a page that fills the conversation. */
const MARGIN = 8;

const px = ({ left, top, width, height }: Box) => ({ left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });

function roomOf(room: HTMLElement): Box {
  const { left, top, width, height } = room.getBoundingClientRect();
  return { left: left + MARGIN, top, width: width - 2 * MARGIN, height: height - MARGIN };
}

/**
 * A page that grows from its place in the answer to the whole conversation
 * and back. It is always the same element, only its box changes: a frame
 * moved in the document would load again and lose what the user did in it.
 * Nothing above it may have a `transform`, or `fixed` would count from there.
 */
export function usePageSize(big: boolean, visible: boolean, roomRef: RefObject<HTMLElement | null>) {
  const slotRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Box | null>(null);
  const was = useRef(big);

  useLayoutEffect(() => {
    const el = roomRef.current;
    if (!big || !el) return;
    const measure = () => setRoom(roomOf(el));
    measure();
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [big, roomRef]);

  useLayoutEffect(() => {
    if (was.current === big) return;
    was.current = big;
    const page = pageRef.current;
    const slot = slotRef.current?.getBoundingClientRect();
    if (!page?.animate || !slot || !roomRef.current || prefersReducedMotion()) return;
    const full = roomOf(roomRef.current);
    // Growing, the box is measured from the window; going back, from the slot.
    const frames = big
      ? [px(slot), px(full)]
      : [px({ ...full, left: full.left - slot.left, top: full.top - slot.top }), px({ left: 0, top: 0, width: slot.width, height: slot.height })];
    page.animate(frames, { duration: GROW_MS, easing: EASE });
  }, [big, roomRef]);

  const style: React.CSSProperties = big && room
    ? { position: "fixed", ...px(room), zIndex: 15, visibility: visible ? "visible" : undefined }
    : { position: "absolute", left: 0, top: 0, width: "100%", height: "100%" };
  return { slotRef, pageRef, style };
}
