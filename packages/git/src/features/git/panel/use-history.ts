import { useCallback, useEffect, useRef, useState } from "react";
import { ipc, type CommitLog } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";

const PAGE = 60;
/** The backend gives no more in one answer. */
const MAX_AT_ONCE = 1000;
const SETTLE_MS = 150;

/** The text once the typing pauses; the empty text at once. */
function useSettled(text: string): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return text === "" ? "" : settled;
}

/**
 * The commits of every branch, newest first, a page at a time. Read again when
 * the repository was (`status` is a new object after a commit, a pull, the end
 * of a turn), never on a timer and never while hidden. An answer to an older
 * question is dropped.
 */
export function useHistory({ repoPath, status, visible, query }: {
  repoPath: string;
  /** Another one when the repository was read again. */
  status: unknown;
  visible: boolean;
  query: string;
}) {
  const asked = useSettled(query.trim());
  const [log, setLog] = useState<(CommitLog & { query: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const turn = useRef(0);
  const paging = useRef(false);
  const current = useRef(log);
  current.current = log;

  useEffect(() => {
    if (!visible || !status) return;
    const mine = ++turn.current;
    paging.current = false;
    const shown = current.current?.query === asked ? current.current.commits.length : 0;
    ipc.gitLog(repoPath, Math.min(Math.max(shown, PAGE), MAX_AT_ONCE), true, asked).then(
      (next) => {
        if (turn.current !== mine) return;
        // The same commits again: the rows on screen stay the ones they are.
        setLog((old) => {
          const fresh = { ...next, query: asked };
          return JSON.stringify(old) === JSON.stringify(fresh) ? old : fresh;
        });
        setError(null);
      },
      (err: unknown) => turn.current === mine && setError(errorText(err)),
    );
    return () => {
      turn.current++;
    };
  }, [repoPath, status, visible, asked]);

  const loadMore = useCallback(() => {
    const shown = current.current;
    if (paging.current || !shown?.more) return;
    paging.current = true;
    const mine = turn.current;
    ipc.gitLog(repoPath, PAGE, true, shown.query, shown.commits.length).then(
      (next) => {
        if (turn.current !== mine) return;
        paging.current = false;
        setError(null);
        setLog((old) => {
          if (!old) return old;
          const known = new Set(old.commits.map((commit) => commit.id));
          const fresh = next.commits.filter((commit) => !known.has(commit.id));
          return { ...old, commits: [...old.commits, ...fresh], more: next.more && fresh.length > 0 };
        });
      },
      (err: unknown) => {
        if (turn.current !== mine) return;
        paging.current = false;
        setError(errorText(err));
      },
    );
  }, [repoPath]);

  // While another search is being read, the old one is not its answer.
  return { log: log?.query === asked ? log : null, error, loadMore };
}
