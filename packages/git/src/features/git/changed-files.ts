import type { GitFileEntry, GitStatus } from "@thock/ipc";

/** One changed file, whatever git calls its changes. */
export interface ChangedFile extends GitFileEntry {
  /** Git does not know it yet. */
  untracked: boolean;
  /** It has changes outside the index: they can be discarded, and they are
   *  what its diff shows. False when everything is already staged. */
  inWorktree: boolean;
  /** It has changes in the index. With `inWorktree`, its diff has two parts. */
  inIndex: boolean;
}

/** Deleted files have nothing on disk to open. */
export const isDeleted = (status: string) => status.toLowerCase().startsWith("d");

/** The files whose path holds the text, in any case. */
export function filterFiles(files: ChangedFile[], query: string): ChangedFile[] {
  const text = query.trim().toLowerCase();
  return text === "" ? files : files.filter((f) => f.path.toLowerCase().includes(text));
}

/**
 * The three lists of `git status` as one, by path: a file staged in part is
 * one row with the sum of its lines. Which files a commit takes is said by
 * the checkboxes alone; the index is arranged at commit time.
 */
export function changedFiles(status: GitStatus): ChangedFile[] {
  const byPath = new Map<string, ChangedFile>();
  for (const entry of status.staged) byPath.set(entry.path, { ...entry, untracked: false, inWorktree: false, inIndex: true });
  const add = (entry: GitFileEntry, untracked: boolean) => {
    const staged = byPath.get(entry.path);
    const sum = (a?: number, b?: number) => (a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0));
    byPath.set(entry.path, {
      ...entry,
      // New in the index and edited since: still a new file.
      status: staged?.status.toLowerCase().startsWith("a") && !entry.status.toLowerCase().startsWith("d") ? staged.status : entry.status,
      additions: sum(staged?.additions, entry.additions),
      deletions: sum(staged?.deletions, entry.deletions),
      untracked: untracked && !staged,
      inWorktree: true,
      inIndex: staged !== undefined,
    });
  };
  for (const entry of status.unstaged) add(entry, false);
  for (const entry of status.untracked) add(entry, true);
  return [...byPath.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
