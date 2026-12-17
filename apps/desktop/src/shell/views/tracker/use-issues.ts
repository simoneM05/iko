import { useCallback, useEffect, useRef, useState } from "react";
import { ipc, type GithubIssue, type GithubIssues } from "@thock/ipc/ipc";

/** What is on screen. `data` stays while a refresh runs, so the page never
 *  blanks; `error` without data is a full-page error, with data a line. */
interface Load {
  data: GithubIssues | null;
  loading: boolean;
  error: string | null;
  at: Date | null;
}
const EMPTY: Load = { data: null, loading: false, error: null, at: null };

/** Pages of 100 open issues read at first, and added by each "Load more"
 *  (the backend's default, `OPEN_PAGES` in `read.rs`, is the same). */
export const PAGE_STEP = 3;

/** A project's issues: read when the project changes and on `refresh`, never
 *  on a timer (GitHub cannot notify a desktop app without a server between). */
export function useIssues(path: string | null) {
  const [load, setLoad] = useState<Load>(EMPTY);
  const request = useRef(0);
  /** Pages of open issues every read asks for: "Load more" raises it, and
   *  refreshes keep it, so what was loaded does not vanish after an edit. */
  const pages = useRef(PAGE_STEP);
  /** Issues the board's read does not hold but the user reached here: created
   *  a moment ago (GitHub's list can be behind) or found by a GitHub search.
   *  Kept, with their edits, until a read holds them or the project changes. */
  const kept = useRef(new Map<number, GithubIssue>());
  /** Changes with the project: a search's answer for another one is dropped. */
  const project = useRef(0);

  /** Answers of an older request, or of another project, are dropped. */
  const read = useCallback(async (target: string): Promise<boolean> => {
    const mine = ++request.current;
    setLoad((l) => ({ ...l, loading: true, error: null }));
    try {
      const answer = await ipc.gitGithubIssues(target, pages.current);
      if (mine !== request.current) return true;
      for (const i of answer.issues) kept.current.delete(i.number);
      const data = { ...answer, issues: [...kept.current.values(), ...answer.issues] };
      setLoad({ data, loading: false, error: null, at: new Date() });
      return true;
    } catch (e) {
      if (mine === request.current) setLoad((l) => ({ ...l, loading: false, error: String(e) }));
      return false;
    }
  }, []);

  useEffect(() => {
    setLoad(EMPTY);
    project.current += 1;
    kept.current.clear();
    pages.current = PAGE_STEP;
    if (path) void read(path);
    return () => {
      request.current += 1;
    };
  }, [path, read]);

  /** Resolves to whether GitHub answered. */
  const refresh = useCallback(() => (path ? read(path) : Promise.resolve(false)), [path, read]);

  /** The next open issues: the same read with more pages. If GitHub does not
   *  answer, later refreshes go back to asking for what is on screen. */
  const more = useCallback(async () => {
    if (!path) return false;
    const before = pages.current;
    pages.current = before + PAGE_STEP;
    const ok = await read(path);
    if (!ok && pages.current === before + PAGE_STEP) pages.current = before;
    return ok;
  }, [path, read]);

  /** After an edit: show it at once, then read GitHub again to be sure. */
  const changed = useCallback(
    (number: number, patch: Partial<GithubIssue>) => {
      const fresh = kept.current.get(number);
      if (fresh) kept.current.set(number, { ...fresh, ...patch });
      setLoad((l) =>
        l.data ? { ...l, data: { ...l.data, issues: l.data.issues.map((i) => (i.number === number ? { ...i, ...patch } : i)) } } : l,
      );
      void refresh();
    },
    [refresh],
  );

  /** A new issue: shown at once, then GitHub is read for the rest. */
  const added = useCallback(
    (issue: GithubIssue) => {
      kept.current.set(issue.number, issue);
      setLoad((l) => (l.data ? { ...l, data: { ...l.data, issues: [issue, ...l.data.issues] } } : l));
      void refresh();
    },
    [refresh],
  );

  /** Searches GitHub for `text` and adds what it finds that is not loaded.
   *  Resolves to the numbers found (loaded or not); rejects with GitHub's
   *  error code. Nothing is added if the project changed meanwhile. */
  const search = useCallback(
    async (text: string): Promise<number[]> => {
      if (!path) return [];
      const at = project.current;
      const found = await ipc.gitGithubIssueSearch(path, text);
      if (at !== project.current) return [];
      // Kept before any read lands, the running one included: a read drops
      // those it holds itself, so none is listed twice.
      for (const i of found) kept.current.set(i.number, i);
      setLoad((l) => {
        if (!l.data) return l;
        const have = new Set(l.data.issues.map((i) => i.number));
        const fresh = found.filter((i) => !have.has(i.number));
        return fresh.length > 0 ? { ...l, data: { ...l.data, issues: [...fresh, ...l.data.issues] } } : l;
      });
      return found.map((i) => i.number);
    },
    [path],
  );

  return { ...load, refresh, more, changed, added, search };
}
