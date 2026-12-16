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

/** A project's issues: read when the project changes and on `refresh`, never
 *  on a timer (GitHub cannot notify a desktop app without a server between). */
export function useIssues(path: string | null) {
  const [load, setLoad] = useState<Load>(EMPTY);
  const request = useRef(0);
  /** Issues created here that GitHub's list does not have yet: it can be a
   *  moment behind, and a new issue must not vanish. */
  const created = useRef(new Map<number, GithubIssue>());

  /** Answers of an older request, or of another project, are dropped. */
  const read = useCallback(async (target: string): Promise<boolean> => {
    const mine = ++request.current;
    setLoad((l) => ({ ...l, loading: true, error: null }));
    try {
      const answer = await ipc.gitGithubIssues(target);
      if (mine !== request.current) return true;
      for (const i of answer.issues) created.current.delete(i.number);
      const data = { ...answer, issues: [...created.current.values(), ...answer.issues] };
      setLoad({ data, loading: false, error: null, at: new Date() });
      return true;
    } catch (e) {
      if (mine === request.current) setLoad((l) => ({ ...l, loading: false, error: String(e) }));
      return false;
    }
  }, []);

  useEffect(() => {
    setLoad(EMPTY);
    created.current.clear();
    if (path) void read(path);
    return () => {
      request.current += 1;
    };
  }, [path, read]);

  /** Resolves to whether GitHub answered. */
  const refresh = useCallback(() => (path ? read(path) : Promise.resolve(false)), [path, read]);

  /** After an edit: show it at once, then read GitHub again to be sure. */
  const changed = useCallback(
    (number: number, patch: Partial<GithubIssue>) => {
      const fresh = created.current.get(number);
      if (fresh) created.current.set(number, { ...fresh, ...patch });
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
      created.current.set(issue.number, issue);
      setLoad((l) => (l.data ? { ...l, data: { ...l.data, issues: [issue, ...l.data.issues] } } : l));
      void refresh();
    },
    [refresh],
  );

  return { ...load, refresh, changed, added };
}
