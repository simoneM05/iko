import { useEffect, useState } from "react";
import { ipc, type NameHit, type SearchHit } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";

const DELAY_MS = 140;
/** This window, for the backend: a new search stops the one before it. */
const CLIENT = `files-${Math.random().toString(36).slice(2)}`;
let turns = 0;

interface Found {
  names: NameHit[];
  lines: SearchHit[];
  /** There are more lines than the ones here. */
  more: boolean;
  error: string | null;
  /** The text `names` answers, and the one everything answers. */
  namesOf: string;
  allOf: string;
}
const NOTHING: Found = { names: [], lines: [], more: false, error: null, namesOf: "", allOf: "" };

export interface FileSearch extends Pick<Found, "names" | "lines" | "more" | "error"> {
  /** `names` belong to the text written now, not to the one before. */
  namesReady: boolean;
  searching: boolean;
}

/**
 * Files and lines of `root` for `query`; null while nothing is written. The
 * results of the previous text stay until the new ones arrive, and an answer
 * that arrives late is dropped.
 */
export function useFileSearch(root: string, query: string): FileSearch | null {
  const text = query.trim();
  const [found, setFound] = useState<Found>(NOTHING);
  useEffect(() => {
    if (!text || !root) {
      setFound(NOTHING);
      return;
    }
    let live = true;
    let reading = false;
    const timer = setTimeout(() => {
      reading = true;
      const names = ipc.searchNames(root, text).then((hits) => {
        if (live) setFound((last) => ({ ...last, names: hits, namesOf: text }));
      });
      const lines = ipc.searchText(root, text, CLIENT, ++turns).then(({ hits, more }) => {
        if (live) setFound((last) => ({ ...last, lines: hits, more }));
      }).finally(() => {
        reading = false;
      });
      void Promise.allSettled([names, lines]).then(([byName, byText]) => {
        if (!live) return;
        const failed = [byName, byText].find((result) => result.status === "rejected");
        setFound((last) => ({
          names: byName.status === "fulfilled" ? last.names : [],
          lines: byText.status === "fulfilled" ? last.lines : [],
          more: byText.status === "fulfilled" && last.more,
          error: failed ? errorText(failed.reason) : null,
          namesOf: text,
          allOf: text,
        }));
      });
    }, DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
      // An empty search only stops the running one; its answer is of no use.
      if (reading) ipc.searchText(root, "", CLIENT, ++turns).catch(() => undefined);
    };
  }, [root, text]);
  if (!text) return null;
  const { names, lines, more, error } = found;
  return { names, lines, more, error, namesReady: found.namesOf === text, searching: found.allOf !== text };
}
