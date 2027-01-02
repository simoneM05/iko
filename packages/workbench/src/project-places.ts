import type { Workspace, WorktreeInfo } from "@thock/ipc";
import { folderKey, openWorktree, worktreeName } from "./looking";

/** A folder the Git and Files pages can show: a project, or a worktree of the
 *  one before it. */
export interface ProjectPlace {
  path: string;
  name: string;
  /** Folder of the project it belongs to; its own when it is one. */
  project: string;
  worktree: boolean;
  /** As git last said; null for a project, and for a detached worktree. */
  branch: string | null;
  /** Kitsubi lists it. One made by an agent, or in a terminal, is only in git. */
  listed: boolean;
  /** Git remembers it, its folder is not there. */
  missing: boolean;
  /** Title of the chat whose agent works here from another folder. */
  chat?: string;
}

/** Every open project, each with all its worktrees after it: those Kitsubi lists,
 *  then those only git knows, whoever made them. */
export function projectPlaces(workspaces: readonly Workspace[], lists: Readonly<Record<string, readonly WorktreeInfo[]>>): ProjectPlace[] {
  const listed = new Set(workspaces.map(({ path }) => folderKey(path)));
  return workspaces.filter(({ kind }) => kind !== "worktree").flatMap((project) => {
    const inGit = lists[project.path] ?? [];
    const known = new Map(inGit.map((worktree) => [folderKey(worktree.path), worktree]));
    const place = { project: project.path, worktree: true };
    return [
      { ...place, path: project.path, name: project.name, worktree: false, branch: null, listed: true, missing: false },
      ...workspaces.filter(({ parentId }) => parentId === project.id).map(({ path, name }) => {
        const worktree = known.get(folderKey(path));
        return { ...place, path, name: worktree?.branch ?? name, branch: worktree?.branch ?? null, listed: true, missing: worktree?.prunable ?? false };
      }),
      ...inGit.filter(({ path, isMain }) => !isMain && !listed.has(folderKey(path))).map((worktree) => ({
        ...place, path: worktree.path, name: worktreeName(worktree), branch: worktree.branch, listed: false, missing: worktree.prunable,
      })),
    ];
  });
}

/** Makes sure the folder can be read: a worktree Kitsubi does not list has to be
 *  opened first. */
export const openPlace = async ({ listed, project, path }: ProjectPlace): Promise<void> => {
  if (!listed) await openWorktree(project, path);
};
