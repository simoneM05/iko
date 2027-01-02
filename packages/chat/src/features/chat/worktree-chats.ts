import { ipc, type Workspace } from "@thock/ipc";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
import { folderKey, type Look } from "@thock/workbench/looking";
import { ownerWorkspacePath } from "./session-owner";
import { useChatStore } from "./store";

const listed = (path: string) => useChatStore.getState().workspaces.find((workspace) => folderKey(workspace.path) === folderKey(path));

/** Lists a worktree under its project, if it is not yet. `project` is the
 *  folder of any chat of that project. */
export async function listWorktree(project: string, { path, branch }: Look): Promise<Workspace> {
  const known = listed(path);
  if (known) return known;
  const { workspaces, refreshWorkspaces } = useChatStore.getState();
  const owner = ownerWorkspacePath(project, workspaces.map((workspace) => workspace.path));
  const parent = workspaces.find((workspace) => workspace.path === owner);
  if (!parent) throw new Error(`no project holds ${project}`);
  const added = await ipc.addWorktreeWorkspace(path, parent.parentId ?? parent.id, branch ? { worktree: { branch } } : undefined);
  await refreshWorkspaces();
  return listed(path) ?? added;
}

/** A new conversation in the worktree, listed under its project. */
export async function talkInWorktree(project: string, worktree: Look): Promise<void> {
  const { path } = await listWorktree(project, worktree);
  useChatStore.getState().startNewChat(path, undefined, dismissCenterSurfaces);
}
