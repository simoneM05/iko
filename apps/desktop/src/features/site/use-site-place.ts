import { useEffect, type RefObject } from "react";
import type { SiteViewArea } from "@thock/ipc";
import type { SiteView } from "@thock/workbench/features/site/site-view";

/** Changes far from the panel (an answer being written) may bring something in
 *  front of it, a notice for example: seen, but not at every word. */
const FAR_CHANGE_MS = 150;
/** Points of the place looked at, across and down. */
const COLUMNS = [0.02, 0.2, 0.4, 0.6, 0.8, 0.98];
const ROWS = [0.02, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 0.98];

const areaOf = (rect: DOMRect): SiteViewArea => ({ x: rect.x, y: rect.y, width: rect.width, height: rect.height, pageWidth: window.innerWidth });
const meet = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** A glass draws its edge line outside its own box (glass.css). */
const RIM = 1;
const boxOf = (element: Element) => {
  const { x, y, width, height } = element.getBoundingClientRect();
  const rim = element.hasAttribute("data-panel-glass") && width > 0 && height > 0 ? RIM : 0;
  return new DOMRect(x - rim, y - rim, width + 2 * rim, height + 2 * rim);
};

/** The glass panels over the place, however little of it they cover: the points
 *  below miss a narrow strip. The page never sits in the glass it is under. */
function glassesOver(place: Element, at: DOMRect): Element[] {
  const own = place.closest("[data-shell-panel]");
  const layer = (panel: Element | null) => Number(panel instanceof HTMLElement ? panel.style.zIndex : 0) || 0;
  return [...document.querySelectorAll("[data-panel-glass]")].filter((glass) => {
    const panel = glass.closest("[data-shell-panel]");
    return !glass.contains(place) && meet(boxOf(glass), at) && (panel === own || layer(panel) > layer(own));
  });
}

/** What is drawn in front of `place`: the panels over it, menus and hints,
 *  wherever they are, and whatever a point of the place is under (a dialog). */
export function inFrontOf(place: Element, at: DOMRect): DOMRect[] {
  const found = new Set<Element>([...document.querySelectorAll("[data-radix-popper-content-wrapper]"), ...glassesOver(place, at)]);
  for (const down of ROWS) {
    for (const across of COLUMNS) {
      const hit = document.elementFromPoint(at.left + at.width * across, at.top + at.height * down);
      if (!hit || hit === place || place.contains(hit) || hit.contains(place)) continue;
      let front = hit.closest("[data-panel-glass],[data-radix-popper-content-wrapper]") ?? hit;
      // The whole of it, not the word under the point.
      if (front === hit) while (front.parentElement && !front.parentElement.contains(place)) front = front.parentElement;
      found.add(front.getBoundingClientRect().width > 0 ? front : hit);
    }
  }
  return [...found].map(boxOf).filter((rect) => rect.width > 0 && rect.height > 0 && meet(rect, at));
}

/**
 * Keeps the page of the web over the place the panel left for it. The page is
 * above everything Kitsubi draws, so it is told where it goes and what must stay in
 * front of it, every time one of the two changes. Nothing polls: with nothing
 * moving, nothing is measured. `view` null: there is no page to place yet.
 */
export function useSitePlace(box: RefObject<HTMLElement | null>, view: SiteView | null) {
  useEffect(() => {
    const place = box.current;
    if (!view || !place) return;
    let sent = "";
    let frame = 0;
    let later: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      frame = 0;
      const at = place.getBoundingClientRect();
      const area = at.width > 0 && at.height > 0 ? areaOf(at) : null;
      const inFront = area ? inFrontOf(place, at).map(areaOf) : [];
      const next = JSON.stringify([area, inFront]);
      if (next === sent) return;
      sent = next;
      view.place(area, inFront);
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const inATime = () => {
      later ??= setTimeout(() => {
        later = undefined;
        soon();
      }, FAR_CHANGE_MS);
    };
    const app = [...document.body.children].find((child) => child.contains(place));
    const near = (target: Node) => {
      const element = target instanceof Element ? target : target.parentElement;
      return !element || !app?.contains(element) || element.contains(place) || element.closest("[data-shell-panel]") !== null;
    };
    const changes = new MutationObserver((records) => (records.some((record) => near(record.target)) ? soon() : inATime()));
    changes.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "class", "hidden", "data-state"] });
    const size = new ResizeObserver(soon);
    size.observe(place);
    window.addEventListener("resize", soon);
    // A panel slides in: its last place is the one it stops at.
    const settled = ["animationend", "transitionend"] as const;
    for (const event of settled) document.addEventListener(event, soon, true);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(later);
      changes.disconnect();
      size.disconnect();
      window.removeEventListener("resize", soon);
      for (const event of settled) document.removeEventListener(event, soon, true);
      view.place(null);
    };
  }, [box, view]);
}
