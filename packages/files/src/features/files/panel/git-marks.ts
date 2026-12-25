import { useEffect, useMemo, useState } from "react";
import { ipc, type FileTreeColor, type GitStatus, type RepositorySummary } from "@thock/ipc";
import { joinPath, useFilesStore } from "../store";

export type GitLetter = "M" | "A" | "U" | "R";

export interface GitMarks {
  /** By absolute path. */
  letters: Record<string, GitLetter>;
  /** Folders with a change somewhere inside. */
  changedDirs: ReadonlySet<string>;
}

const READ_DELAY_MS = 150;

/** Every folder between the root and `rel`, `rel` itself excluded. */
function addFolders(dirs: Set<string>, root: string, rel: string) {
  for (let at = rel.indexOf("/"); at > 0; at = rel.indexOf("/", at + 1)) dirs.add(joinPath(root, rel.slice(0, at)));
}

/**
 * The letters of the tree. `git status` knows them all when the project is a
 * repository; its paths start at the repository, so for a project inside a
 * bigger one, and for repositories inside the project, the colors the tree
 * already has for the folders it read are used.
 */
export function gitMarks(
  root: string,
  status: GitStatus | null,
  fileColors: Record<string, Record<string, FileTreeColor>>,
  repositories: Record<string, RepositorySummary>,
): GitMarks {
  const letters: Record<string, GitLetter> = {};
  const changedDirs = new Set<string>();
  const inside = (path: string) => path.slice(joinPath(root, "").length);
  const known = status !== null && repositories[root] !== undefined;
  const nested = Object.values(repositories).filter((repository) => repository.path !== root);

  for (const [dir, colors] of Object.entries(fileColors)) {
    if (known && !nested.some(({ path }) => dir === path || dir.startsWith(joinPath(path, "")))) continue;
    for (const [name, color] of Object.entries(colors)) {
      if (color !== "modified" && color !== "untracked") continue;
      const path = joinPath(dir, name);
      letters[path] = color === "modified" ? "M" : "U";
      addFolders(changedDirs, root, inside(path));
    }
  }
  for (const repository of nested) {
    if (repository.changed + repository.untracked === 0) continue;
    changedDirs.add(repository.path);
    addFolders(changedDirs, root, inside(repository.path));
  }
  if (known) {
    const put = (rel: string, letter: GitLetter | null) => {
      const path = rel.replace(/\/$/, "");
      // A folder Git does not list the content of.
      if (path !== rel) changedDirs.add(joinPath(root, path));
      else if (letter) letters[joinPath(root, path)] = letter;
      addFolders(changedDirs, root, path);
    };
    // A deleted file has no row: only its folders show it.
    for (const { path, status: kind } of status.unstaged) put(path, kind === "deleted" ? null : "M");
    for (const { path, status: kind } of status.staged) {
      put(path, kind === "added" ? "A" : kind === "renamed" ? "R" : kind === "deleted" ? null : "M");
    }
    for (const { path } of status.untracked) put(path, "U");
  }
  return { letters, changedDirs };
}

type Files = ReturnType<typeof useFilesStore.getState>;

/** The tree was read again, or the file of the glass was saved. */
function changedOnDisk(now: Files, before: Files): boolean {
  if (now.refreshing) return false;
  if (before.refreshing) return true;
  const path = now.glassFile;
  const file = path === null ? undefined : now.fileStates[path];
  const last = path === null ? undefined : before.fileStates[path];
  if (file && last && file.loadNonce === last.loadNonce && file.content !== last.content) return true;
  return now.children !== before.children &&
    Object.keys(now.children).some((dir) => before.children[dir] && before.children[dir] !== now.children[dir]);
}

/** The Git letters of the project, read again when its files change. */
export function useGitMarks(root: string): GitMarks {
  const fileColors = useFilesStore((s) => s.fileColors);
  const repositories = useFilesStore((s) => s.repositories);
  const [status, setStatus] = useState<GitStatus | null>(null);
  useEffect(() => {
    if (!root) return;
    let asked = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      const mine = ++asked;
      const land = (next: GitStatus | null) => {
        if (mine === asked) setStatus(next);
      };
      // Not a repository, or no Git: there are no letters to show.
      ipc.gitStatus(root).then(land, () => land(null));
    };
    read();
    const stop = useFilesStore.subscribe((now, before) => {
      if (!changedOnDisk(now, before)) return;
      clearTimeout(timer);
      timer = setTimeout(read, READ_DELAY_MS);
    });
    return () => {
      asked = -1;
      clearTimeout(timer);
      stop();
    };
  }, [root]);
  return useMemo(() => gitMarks(root, status, fileColors, repositories), [root, status, fileColors, repositories]);
}
