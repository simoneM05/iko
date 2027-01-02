import { create } from "zustand";
import type { CommitInfo, StashEntry } from "@thock/ipc";
import { registerCenterSurface } from "@thock/workbench/features/chat/center-surfaces";
import { useWindow } from "./window-state";

/** A branch, and the folder that has it checked out, if one does. */
export interface BranchPlace {
  name: string;
  path?: string;
}

/** The repository the tree is about. */
export interface RepoPlace {
  /** The folder of the project. */
  home: string;
  /** Its main branch, the trunk of the tree. */
  base: string;
  /** Every branch that is checked out in a folder. */
  held: readonly BranchPlace[];
  /** Titles of its last commits, for a new message in the same style. */
  titles: string[];
  /** Where the remote shows its commits. */
  webUrl: string | null;
  /** The commits read so far, newest first. */
  commits: readonly CommitInfo[];
}

/** What is read beside the page, in a panel over the conversation: all the files not committed in its folder, where
 *  the message is written elsewhere, one commit,
 *  one stash, two branches compared, or a list of commits. `from` is where its
 *  Back goes. */
export type Reading = { repo: RepoPlace; branch: BranchPlace; from?: Reading } & (
  | { kind: "branch" }
  | { kind: "commit"; commit: CommitInfo }
  | { kind: "stash"; stash: StashEntry }
  | { kind: "changes"; file: string }
  /** What the branch has more than `with`. */
  | { kind: "compare"; with: string }
  /** A branch: what is not in a commit, or the commit `pick`. */
  | { kind: "log"; of: "branch"; pick?: string }
  | { kind: "log"; of: "all" | "reflog" }
  | { kind: "log"; of: "file"; file: string }
);

/** `folder` is the one of a chat, read without the page of Git. */
export const useReading = create<{ now: Reading | null; folder: string | null }>(() => ({ now: null, folder: null }));
export const read = (now: Reading): void => useReading.setState({ now });
export const stopReading = (): void => useReading.setState({ now: null, folder: null });
/** Reads what was done in a folder; the same one again closes it. */
export const readFolder = (path: string): void => useReading.setState(({ folder }) => ({ now: null, folder: folder === path ? null : path }));

/** From what is read to the work of another folder; nothing opens by itself. */
export const followFolder = (path: string): void => useReading.setState((s) => (s.folder === path || !(s.now || s.folder) ? s : { now: null, folder: path }));

/** The same for what is the same thing to read. */
export function readingKey(what: Reading): string {
  if (what.kind === "log") return `${what.repo.home} log ${what.of} ${what.of === "file" ? what.file : what.branch.name}`;
  if (what.kind === "compare") return `${what.repo.home} compare ${what.with} ${what.branch.name}`;
  const which = what.kind === "commit" ? what.commit.id : what.kind === "stash" ? what.stash.id : what.branch.name;
  return `${what.repo.home} ${what.kind} ${which}`;
}

// It stays from one chat to the next; a file or a tool that opens takes the
// place, unless it is pinned.
registerCenterSurface("git-reading", (by) => {
  if (by && !useWindow.getState().pinned) stopReading();
});
