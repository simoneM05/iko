import { useLayoutEffect, useRef, type RefObject } from "react";

/** As the panel itself opens (--k-ease-glide). */
const TIMING: KeyframeAnimationOptions = { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

/**
 * Rows that change place glide to the new one instead of jumping, and a new
 * one fades in. Rows are the `[data-glide]` children of `list`, which must be
 * their offset parent. `order` says when to look; with another `scene` it is
 * another list, which just appears. Positions are read from the layout, so
 * scrolling and a glide still going on do not count.
 */
export function useGlide(list: RefObject<HTMLElement | null>, order: string, scene: string): void {
  const before = useRef<{ scene: string; places: Map<string, number> } | null>(null);
  useLayoutEffect(() => {
    const box = list.current;
    if (!box) return;
    const rows = [...box.querySelectorAll<HTMLElement>("[data-glide]")];
    const places = new Map(rows.map((row) => [row.dataset.glide!, row.offsetTop]));
    const last = before.current;
    before.current = { scene, places };
    if (!last || last.scene !== scene) return;
    if (typeof box.animate !== "function" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    // Those out of sight, before and after, have nothing to show.
    const view = box.closest<HTMLElement>("[data-chat-scroller]");
    const from = view?.scrollTop ?? 0;
    const to = from + (view?.clientHeight ?? 0);
    const inSight = (top: number) => top > from - 64 && top < to;
    for (const row of rows) {
      const now = places.get(row.dataset.glide!)!;
      const old = last.places.get(row.dataset.glide!);
      if (old === undefined) {
        if (inSight(now)) row.animate([{ opacity: 0 }, { opacity: 1 }], TIMING);
        continue;
      }
      if (old === now || (!inSight(old) && !inSight(now))) continue;
      row.animate([{ transform: `translateY(${old - now}px)` }, { transform: "none" }], TIMING);
    }
  }, [list, order, scene]);
}
