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
