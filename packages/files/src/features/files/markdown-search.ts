import {
  findTextMatches,
  highlightSupported,
  type TextSearchOptions,
} from "@thock/ipc/dom-text-search";

/**
 * Find inside the file Markdown preview (⌘F): matches are colored with the CSS Custom Highlight API,
 * without touching the DOM Streamdown renders. Shares the underlying text matching with chat search
 * (`@/lib/dom-text-search`) under its own highlight name, so both can be on at once without overriding each other.
 */

const HIGHLIGHT_ALL = "thock-md-search";
const HIGHLIGHT_CURRENT = "thock-md-search-current";

/** Margin (px) kept above and below a match scrolled into view, so it doesn't sit hard against the edge. */
const SCROLL_MARGIN = 24;

export function clearMarkdownSearchHighlights(): void {
  if (!highlightSupported()) return;
  CSS.highlights.delete(HIGHLIGHT_ALL);
  CSS.highlights.delete(HIGHLIGHT_CURRENT);
}

/** All matches inside the preview container as Ranges in document order (returned even without highlight support,
 *  so the caller can still count and scroll). */
export function findMarkdownMatches(
  root: HTMLElement,
  query: string,
  options?: TextSearchOptions,
): Range[] {
  const doc = root.ownerDocument;
  return findTextMatches(root, query, options).map(({ node, start, end }) => {
    const range = doc.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    return range;
  });
}

/** All matches get the normal background; the one at `currentIndex` goes into the CURRENT group (higher priority). */
export function paintMarkdownSearchHighlights(
  ranges: Range[],
  currentIndex: number,
): void {
  clearMarkdownSearchHighlights();
  if (!highlightSupported()) return;
  const all: Range[] = [];
  const current: Range[] = [];
  ranges.forEach((range, index) => {
    (index === currentIndex ? current : all).push(range);
  });
  if (all.length > 0) CSS.highlights.set(HIGHLIGHT_ALL, new Highlight(...all));
  if (current.length > 0) {
    const highlight = new Highlight(...current);
    highlight.priority = 1;
    CSS.highlights.set(HIGHLIGHT_CURRENT, highlight);
  }
}

/** Scroll only until the match is visible (no-op if already in view): the minimal jump, like browser find,
 *  without scrollIntoView so ancestor containers don't scroll along. */
export function scrollRangeIntoView(
  scrollEl: HTMLElement | null,
  range: Range | undefined,
): void {
  if (!scrollEl || !range) return;
  const rect = range.getBoundingClientRect();
  const box = scrollEl.getBoundingClientRect();
  if (rect.top < box.top + SCROLL_MARGIN) {
    scrollEl.scrollTop += rect.top - box.top - SCROLL_MARGIN;
  } else if (rect.bottom > box.bottom - SCROLL_MARGIN) {
    scrollEl.scrollTop += rect.bottom - box.bottom + SCROLL_MARGIN;
  }
}
