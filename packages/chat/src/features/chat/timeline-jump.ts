import { create } from "zustand";
import type { SnippetPart } from "@thock/ipc";
import { findTimelineMatches, rowSearchText } from "./components/timeline-search";
import type { TimelineRow } from "./components/timeline-rows";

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
    const at = rowSearchText(rows[rowIndex]).search(pattern);
    if (at < 0) continue;
    return findTimelineMatches(rows, query).findIndex(
      (match) => match.rowIndex === rowIndex && match.end > at,
    );
  }
  return -1;
}
