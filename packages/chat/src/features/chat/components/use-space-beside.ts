import { useLayoutEffect, useState, type RefObject } from "react";

/** Whether at least `space` px are free on each side of a column centred in
 *  `outer`. Follows both sizes: the window, the panes and the column width. */
export function useSpaceBeside(outer: RefObject<HTMLElement | null>, column: RefObject<HTMLElement | null>, space: number): boolean {
  const [fits, setFits] = useState(false);
  useLayoutEffect(() => {
    const box = outer.current;
    const inner = column.current;
    if (!box || !inner) return;
    const measure = () => setFits((box.offsetWidth - inner.offsetWidth) / 2 >= space);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [outer, column, space]);
  return fits;
}

/** Keeps `side` px between a scroller's edges and its content, scrollbar
 *  included: Chromium reserves the gutter on both edges, WebKitGTK draws the
 *  scrollbar over the content and reserves nothing. */
export function useEvenSides(scroller: RefObject<HTMLElement | null>, side: number): void {
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const gutter = (box.offsetWidth - box.clientWidth) / 2;
    box.style.paddingInline = `${Math.max(0, side - gutter)}px`;
  }, [scroller, side]);
}
