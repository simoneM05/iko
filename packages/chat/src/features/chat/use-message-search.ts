import { useEffect, useRef, useState } from "react";
import { ipc, type MessageSearchHit, type SearchNear } from "@thock/ipc";

/** Hits fetched per query: small on purpose, the best ones come first. */
const LIMIT = 20;
/** Wait after the last keystroke before a query runs. */
const DEBOUNCE_MS = 300;
/** Message search needs at least this many characters. */
export const MESSAGE_SEARCH_MIN_CHARS = 2;

/** Stable empty, so an unchanged list keeps its identity across renders. */
const EMPTY_HITS: MessageSearchHit[] = [];

/** Backend stats of the last query: its own wall time (microseconds) and the
 *  message count it searched. */
export interface MessageSearchStats {
  elapsedUs: number;
  totalMessages: number;
}

/** Debounced full-text search over the messages, for the search palettes.
 *  While a new query runs the previous hits stay (no flicker): `hitsQuery` is
 *  the query they answer and `loading` says they are not the final ones. */
export function useMessageSearch(
  enabled: boolean,
  trimmedQuery: string,
  options: { debounceMs?: number; near?: SearchNear } = {},
) {
  const { debounceMs = DEBOUNCE_MS } = options;
  const [answer, setAnswer] = useState<{ hits: MessageSearchHit[]; query: string }>({ hits: EMPTY_HITS, query: "" });
  const [pending, setPending] = useState(0);
  // Cleared with the lane, so a leftover number can never label a query it
  // did not run.
  const [stats, setStats] = useState<MessageSearchStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // Tauri invoke cannot be aborted: a growing request id drops late answers.
  const requestSeq = useRef(0);
  // Read when the query runs: moving elsewhere does not search again.
  const near = useRef(options.near);
  near.current = options.near;

  useEffect(() => {
    if (!enabled || trimmedQuery.length < MESSAGE_SEARCH_MIN_CHARS) {
      // Bump the sequence too: an in-flight response must not repopulate a
      // lane the user just switched off.
      requestSeq.current += 1;
      setAnswer({ hits: EMPTY_HITS, query: "" });
      setPending(0);
      setStats(null);
      setLoading(false);
      setFailed(false);
      return;
    }
    const seq = ++requestSeq.current;
    // Debounce window included: from the first keystroke a search is running.
    setLoading(true);
    setFailed(false);
    const timer = setTimeout(() => {
      ipc
        .searchMessages(trimmedQuery, LIMIT, 0, ...(near.current ? [near.current] : []))
        .then((page) => {
          if (requestSeq.current !== seq) return;
          setAnswer({ hits: page.hits, query: trimmedQuery });
          setPending(page.pending);
          setStats({ elapsedUs: page.elapsedUs, totalMessages: page.totalMessages });
          setLoading(false);
        })
        .catch(() => {
          if (requestSeq.current !== seq) return;
          setAnswer({ hits: EMPTY_HITS, query: "" });
          setStats(null);
          setLoading(false);
          setFailed(true);
        });
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [enabled, trimmedQuery, debounceMs]);

  return { hits: answer.hits, hitsQuery: answer.query, pending, stats, loading, failed };
}
