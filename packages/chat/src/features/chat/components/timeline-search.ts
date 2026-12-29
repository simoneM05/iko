import {
  findStringMatches,
  findTextMatches,
  highlightSupported,
  type TextSearchOptions,
} from "@thock/ipc/dom-text-search";
import { pathName, readPrompt, shownText } from "../attachment-refs";
import type { TimelineRow } from "./timeline-rows";

/**
 * In-conversation search (⌘F / Ctrl+F): the data layer counts matches and
 * locates rows, the DOM layer uses the CSS Custom Highlight API to tint
 * mounted rows. The Markdown/process row render pipeline is untouched, so
 * memo and caches of unchanged rows are unaffected.
 */

/** Searchable text of one timeline row: bubble rows use the message body, a
 *  sent one without what only the agent reads;
 *  process rows join the folded thinking/tool steps into one block, and on a
 *  match the search navigation expands the row. */
export function rowSearchText(row: TimelineRow): string {
  if (row.kind === "msg") {
    if (row.message.role !== "user") return row.message.text;
    const sent = readPrompt(row.message.text);
    const text = shownText(sent);
    // What hangs from the message is found by its name too, once.
    const names = [...sent.names, ...sent.files.map(pathName)].filter((name) => name && !text.includes(name));
    return [text, ...names].join("\n");
  }
  if (row.kind === "curtain") return "";
  return row.items.map((item) => item.text).join("\n");
}

export interface TimelineMatch {
  rowIndex: number;
  /** Offsets into `rowSearchText(row)`, used to find the process item. */
  start: number;
  end: number;
}

/** Find all matches, one entry per occurrence in document order (consistent
 *  with the browser find's "3/12" count). Case-insensitive by default;
 *  preview-style find can pass case/wholeWord/regexp. An empty query returns
 *  an empty array. */
export function findTimelineMatches(
  rows: TimelineRow[],
  query: string,
  options?: TextSearchOptions,
): TimelineMatch[] {
  const matches: TimelineMatch[] = [];
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    for (const range of findStringMatches(rowSearchText(rows[rowIndex]), query, options)) {
      matches.push({ rowIndex, start: range.start, end: range.end });
    }
  }
  return matches;
}

const HIGHLIGHT_ALL = "thock-chat-search";
const HIGHLIGHT_CURRENT = "thock-chat-search-current";

/** WKWebView needs Safari 17.2+; without support it degrades to count + jump
 *  + row outline only. */
export function searchHighlightSupported(): boolean {
  return highlightSupported();
}

export function clearSearchHighlights(): void {
  if (!searchHighlightSupported()) return;
  CSS.highlights.delete(HIGHLIGHT_ALL);
  CSS.highlights.delete(HIGHLIGHT_CURRENT);
}

/**
 * Build Ranges for text matches in the rows mounted in the scroll container
 * and register the highlights. The selected occurrence in the current row
 * goes into the CURRENT group (higher priority, drawn over the normal tint),
 * the other matches into the ALL group. Returns the Range of the current
 * match, which the caller uses to scroll the word itself into view: scrolling
 * by row alone would stop at the row start when one long message has several
 * matches.
 *
 * The timeline is a virtual list and unmounted rows have no DOM: the caller
 * repaints after virtualizer mounts / streaming changes (MutationObserver).
 * `currentOccurrence` is the index of the match within the current row
 * (0-based); without `currentRowTotal`, if that part is not mounted yet it
 * falls back to the current row's first visible match.
 *
 * `currentRowTotal` is the number of matches the data layer counted in the
 * current row. Counting runs on the source (Markdown source, folded process
 * items), highlighting on the rendered DOM: link URLs and unexpanded items
 * make the two disagree, and picking a Range by index would then pick the
 * wrong word ("next" jumping backwards). When they disagree the whole row is
 * marked current and no Range is returned, keeping only row positioning.
 */
export function paintSearchHighlights(
  root: HTMLElement,
  query: string,
  currentRowIndex: number | null,
  options?: TextSearchOptions,
  currentOccurrence = 0,
  currentRowTotal?: number,
): Range | null {
  clearSearchHighlights();
  if (!query.trim() || !searchHighlightSupported()) return null;
  const all: Range[] = [];
  const currentRowRanges: Range[] = [];
  for (const match of findTextMatches(root, query, options)) {
    const rowIndex = Number(
      match.node.parentElement?.closest("[data-index]")?.getAttribute("data-index"),
    );
    const range = new Range();
    range.setStart(match.node, match.start);
    range.setEnd(match.node, match.end);
    if (rowIndex === currentRowIndex) currentRowRanges.push(range);
    else all.push(range);
  }
  const countsAgree =
    currentRowTotal === undefined || currentRowRanges.length === currentRowTotal;
  if (!countsAgree) {
    if (all.length > 0) CSS.highlights.set(HIGHLIGHT_ALL, new Highlight(...all));
    if (currentRowRanges.length > 0) {
      const highlight = new Highlight(...currentRowRanges);
      highlight.priority = 1;
      CSS.highlights.set(HIGHLIGHT_CURRENT, highlight);
    }
    return null;
  }
  const active = currentRowRanges[currentOccurrence] ?? currentRowRanges[0] ?? null;
  if (active) {
    for (const range of currentRowRanges) {
      if (range !== active) all.push(range);
    }
  } else {
    all.push(...currentRowRanges);
  }
  if (all.length > 0) CSS.highlights.set(HIGHLIGHT_ALL, new Highlight(...all));
  if (active) {
    const highlight = new Highlight(active);
    // When the same text is in both groups, the current group must be drawn
    // on top.
    highlight.priority = 1;
    CSS.highlights.set(HIGHLIGHT_CURRENT, highlight);
  }
  return active;
}

/** Margin (px) kept above and below a match scrolled into view; no scroll if
 *  it is already in view. */
const SCROLL_MARGIN = 24;

/** Scroll the match only until it is visible, like the browser find; other
 *  ancestors of the scroll container are left alone. */
export function scrollMatchIntoView(
  scrollEl: HTMLElement | null,
  range: Range | null,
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
