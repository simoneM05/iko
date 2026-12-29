import { create } from "zustand";
import type { SnippetPart } from "@thock/ipc";
import { findStringMatches } from "@thock/ipc/dom-text-search";
import { findTimelineMatches, rowSearchText } from "./components/timeline-search";
import type { TimelineRow } from "./components/timeline-rows";
import { indexedText } from "./pasted-text";

/** A message found by the search palette, to be shown in its conversation. */
export interface TimelineJump {
  sessionKey: string;
  /** What the find bar searches for. */
  query: string;
  /** The excerpt the user picked, which tells the message from the others
   *  holding the same words. */
  excerpt: string;
}

/** The jump waiting for its conversation: its timeline takes it as soon as it
 *  is on screen, and clears it. */
export const useTimelineJump = create<{ jump: TimelineJump | null }>(() => ({ jump: null }));

export function requestTimelineJump(sessionKey: string, query: string, snippet: SnippetPart[]) {
  const excerpt = snippet.map((part) => part.text).join("").replace(/^…|…$/g, "").trim();
  // The find bar matches its text as one piece: words found apart from each
  // other fall back to the first one.
  const whole = excerpt.toLowerCase().includes(query.toLowerCase());
  const marked = snippet.find((part) => part.marked && part.text.trim())?.text.trim();
  useTimelineJump.setState({ jump: { sessionKey, query: whole ? query : (marked ?? query), excerpt } });
}

/** Drop `jump`, unless a newer one took its place. */
export function clearTimelineJump(jump: TimelineJump) {
  if (useTimelineJump.getState().jump === jump) useTimelineJump.setState({ jump: null });
}

/** Index, among the find bar's matches, of the one inside the picked excerpt;
 *  -1 when that message is not in `rows` (its page is not loaded yet). */
export function findJumpMatch(rows: TimelineRow[], { query, excerpt }: TimelineJump): number {
  const words = excerpt.split(/\s+/).filter(Boolean).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (words.length === 0) return -1;
  const pattern = new RegExp(words.join("\\s+"));
  // From the end: the same words said again are more likely wanted recent.
  for (let rowIndex = rows.length - 1; rowIndex >= 0; rowIndex--) {
    // The excerpt is cut from the index, which also keeps what the page does
    // not show (tags, brackets of a name): the row is told by that text, and
    // the match by how many come before it.
    const row = rows[rowIndex];
    const text = row.kind === "msg" && row.message.role === "user" ? indexedText(row.message.text) : rowSearchText(row);
    const at = text.search(pattern);
    if (at < 0) continue;
    const before = findStringMatches(text, query).filter((match) => match.end <= at).length;
    const matches = findTimelineMatches(rows, query);
    const first = matches.findIndex((match) => match.rowIndex === rowIndex);
    // Found, but the words are in what the page does not show: the closest
    // match, with no more pages to load.
    if (first < 0) return Math.max(0, matches.findIndex((match) => match.rowIndex > rowIndex));
    const count = matches.filter((match) => match.rowIndex === rowIndex).length;
    return first + Math.min(before, count - 1);
  }
  return -1;
}
