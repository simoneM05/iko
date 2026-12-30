import { useCallback, useLayoutEffect, useRef, useState } from "react";

/** How far down the view a section counts as the one being read. */
const READING_LINE = 0.3;

const calm = () =>
  typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Follows the reading of a long page made of `[data-notes-section]`: the
 * section in front, the progress bar, and the sections that come in as they
 * are reached (`data-wait`, tokens.css). A section waits only while it is
 * below the view, so what is on screen is never hidden, whatever moves it
 * there: the wheel, a jump, a resize or a picture that loads. Another `text`
 * (the language changed) has other sections.
 */
export function useNotesReading(text: string | undefined) {
  const scroller = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [reading, setReading] = useState(0);
  /** The section just chosen stays in front until the reader scrolls: one near
   *  the end of the page may never get to the reading line. */
  const chosen = useRef<number | null>(null);

  useLayoutEffect(() => {
    const view = scroller.current;
    if (!view) return;
    const sections = [...view.querySelectorAll<HTMLElement>("[data-notes-section]")];
    let frame = 0;
    const measure = () => {
      frame = 0;
      const { top, height } = view.getBoundingClientRect();
      if (height === 0) return;
      const room = view.scrollHeight - view.clientHeight;
      if (bar.current) bar.current.style.transform = `scaleX(${room > 0 ? Math.min(1, view.scrollTop / room) : 0})`;
      const tops = sections.map((section) => section.getBoundingClientRect().top - top);
      sections.forEach((section, i) => {
        if (tops[i] < height) delete section.dataset.wait;
      });
      if (chosen.current !== null) return;
      const atEnd = room > 0 && view.scrollTop >= room - 2;
      setReading(atEnd ? sections.length - 1 : Math.max(0, tops.findLastIndex((at) => at <= height * READING_LINE)));
    };
    const { top, height } = view.getBoundingClientRect();
    if (height > 0) {
      for (const section of sections) {
        if (section.getBoundingClientRect().top - top >= height) section.dataset.wait = "";
      }
    }
    const later = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const release = () => {
      chosen.current = null;
    };
    measure();
    view.addEventListener("scroll", later, { passive: true });
    const byHand = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    for (const event of byHand) view.addEventListener(event, release, { passive: true });
    const sizes = new ResizeObserver(later);
    sizes.observe(view);
    if (view.firstElementChild) sizes.observe(view.firstElementChild);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      view.removeEventListener("scroll", later);
      for (const event of byHand) view.removeEventListener(event, release);
    };
  }, [text]);

  const goTo = useCallback((index: number) => {
    const section = scroller.current?.querySelectorAll<HTMLElement>("[data-notes-section]")[index];
    if (!section) return;
    chosen.current = index;
    setReading(index);
    section.scrollIntoView?.({ block: "start", behavior: calm() ? "auto" : "smooth" });
    section.focus({ preventScroll: true });
  }, []);

  return { scroller, bar, reading, goTo };
}
