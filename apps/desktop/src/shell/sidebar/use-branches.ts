import { useEffect, useMemo, useState } from "react";
import type { AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { useGitStore } from "@thock/git/features/git/store";
import { ipc } from "@thock/ipc";

/** The branch each project's folder is on, by path. HEAD alone is read, when
 *  the projects change and when the window comes back: someone may have
 *  switched meanwhile. Where the app reads the whole status, that one is newer. */
export function useBranches(sections: readonly AiChatRepoSection[]): Readonly<Record<string, string>> {
  const paths = useMemo(() => sections.flatMap(({ repos }) => repos.flatMap((repo) => repo.path ?? [])).sort().join("\n"), [sections]);
  const [heads, setHeads] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!paths) return;
    let alive = true;
    const read = () => {
      ipc
        .gitHeads(paths.split("\n"))
        .then((next) => alive && setHeads((old) => (same(old, next) ? old : next)))
        // Without it the rows only miss the branch.
        .catch((error) => console.warn("git heads", error));
    };
    read();
    window.addEventListener("focus", read);
    return () => {
      alive = false;
      window.removeEventListener("focus", read);
    };
  }, [paths]);
  // Joined to a string: the store changes at every status read.
  const known = useGitStore((s) =>
    Object.entries(s.statusByWorkspace)
      .flatMap(([path, status]) => (status?.branch ? `${path}\t${status.branch}` : []))
      .join("\n"),
  );
  return useMemo(() => ({ ...heads, ...Object.fromEntries(known ? known.split("\n").map((line) => line.split("\t") as [string, string]) : []) }), [heads, known]);
}

function same(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}
