import { useEffect, useMemo, useState } from "react";
import { ipc, type GitFileEntry, type GitStatus } from "@thock/ipc";
import { changedFiles } from "../changed-files";
import { useGitStore } from "../store";
import { sumLines } from "./sum-lines";

const MAIN = new Set(["main", "master"]);
const NONE: readonly GitFileEntry[] = [];

/** What a branch has in its commits and the main branch does not. */
async function inCommits(path: string, branch: string): Promise<readonly GitFileEntry[]> {
  for (const base of ["origin/main", "origin/master", "main", "master"]) {
    const files = await ipc.gitCommitFiles(path, `compare:${base}...${branch}`).catch(() => null);
    if (files) return files.files;
  }
  return NONE;
}

/** Lines added and removed by the work in a folder, in a commit or not; null
 *  when there is none, or nobody has read it yet. */
export function useWorkSums(path: string | undefined): { additions: number; deletions: number } | null {
  const status = useGitStore((s) => (path === undefined ? undefined : s.statusByWorkspace[path]));
  const [made, setMade] = useState<{ status: GitStatus; path: string; files: readonly GitFileEntry[] } | null>(null);
  useEffect(() => {
    if (!path || !status?.branch || MAIN.has(status.branch)) return;
    let stale = false;
    void inCommits(path, status.branch).then((files) => !stale && setMade({ status, path, files }));
    return () => {
      stale = true;
    };
  }, [path, status]);
  return useMemo(() => {
    if (!status) return null;
    // Those of the reading before stay until the new answer, on the same branch.
    const own = made?.path === path && made?.status.branch === status.branch ? made!.files : NONE;
    const files = [...changedFiles(status), ...own];
    return files.length > 0 ? sumLines(files) : null;
  }, [status, made, path]);
}
