import { ipc, type GitImageDiff } from "@thock/ipc";
import type { ChangedFile } from "./changed-files";

/** Where the changes of one file are read from. */
export interface DiffSource {
  path: string;
  /** Where the same file is shown twice, which of the two it is. */
  slot?: string;
  /** Changes when the file does: they are read again only then. */
  key: string;
  /** One patch, or two for a file staged in part. `whole`: with every
   *  unchanged line of the file, to open what a diff leaves out. */
  patches: (whole?: boolean) => Promise<string[]>;
  images: () => Promise<GitImageDiff>;
}

/** What tells it from the others shown with it. */
export const slotOf = ({ slot, path }: DiffSource): string => slot ?? path;

/** More lines than a file whose diff is shown can have. */
const WHOLE_FILE = 1_000_000;
const context = (whole: boolean | undefined): [number?] => (whole ? [WHOLE_FILE] : []);

/** A file as it is on disk and in the index, against the last commit. */
export function worktreeSource(repoPath: string, file: ChangedFile): DiffSource {
  const { path, status, additions, deletions, inIndex, inWorktree } = file;
  // A file staged in part has two diffs; the commit takes both.
  const sides = [...(inIndex ? [true] : []), ...(inWorktree ? [false] : [])];
  return {
    path,
    key: JSON.stringify([repoPath, path, status, additions, deletions, inIndex, inWorktree]),
    patches: (whole) => Promise.all(sides.map((staged) => ipc.gitDiff(repoPath, path, staged, ...context(whole)))),
    images: () => ipc.gitDiffImages(repoPath, path, !inWorktree),
  };
}

/** A file as a commit (or a stash) changed it. */
export function commitSource(repoPath: string, id: string, path: string): DiffSource {
  return {
    path,
    key: JSON.stringify([repoPath, id, path]),
    patches: async (whole) => [await ipc.gitCommitDiff(repoPath, id, path, ...context(whole))],
    images: () => ipc.gitCommitImages(repoPath, id, path),
  };
}
