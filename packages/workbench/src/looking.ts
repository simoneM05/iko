import { create } from "zustand";
import { ipc, type WorktreeInfo } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { isWeb } from "@thock/ipc/platform";
import { readStoredJson, writeStored } from "@thock/ipc/storage";

/**
 * Which folder the Git, Files and Terminal panels look at, for each
 * conversation: its own, or another worktree of the same repository. Only the
 * user changes it; the conversation and its agent stay where they are.
 */
export interface Look {
  path: string;
  branch: string | null;
}

export const LOOKING_KEY = "thock.shell.looking";
const MOST = 100;

interface LookingStore {
  /** By conversation (session key), the last one chosen at the end. */
  looks: Record<string, Look>;
  /** Folders the backend opened in this run: it forgets them when Kitsubi closes. */
  opened: ReadonlySet<string>;
  /** The worktrees of a project, by folder of the conversation. */
  lists: Record<string, WorktreeInfo[]>;
  /** Why the last reading of a list failed. */
  failed: Record<string, string>;
  /** By conversation: the worktree it was looking at, no longer there. */
  gone: Record<string, Look>;
  /** By conversation: the agent's worktree the user said no to. */
  dismissed: Record<string, string>;
  /** By conversation: the worktree its agent works in, when it is another one. */
  agents: Record<string, Look>;
  /** The conversation whose list the palette asked to open. */
  asked: string | null;
}

const readLooks = () =>
  readStoredJson(LOOKING_KEY, (value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, Look] => {
        const look = entry[1] as Partial<Look> | null;
        return typeof look?.path === "string" && (look.branch === null || typeof look.branch === "string");
      }))
      : null,
  ) ?? {};

export const useLooking = create<LookingStore>(() => ({ looks: readLooks(), opened: new Set(), lists: {}, failed: {}, gone: {}, dismissed: {}, agents: {}, asked: null }));

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> => {
  const { [key]: _, ...rest } = record;
  return rest;
};

function saveLook(chat: string, look: Look | null): void {
  // Read again: another window of Kitsubi may have written its own.
  const others = Object.entries(without(readLooks(), chat));
  const looks = Object.fromEntries((look ? [...others, [chat, look] as const] : others).slice(-MOST));
  useLooking.setState({ looks });
  writeStored(LOOKING_KEY, JSON.stringify(looks));
}

/** Separators and the case of Windows aside. */
export const folderKey = (path: string): string => {
  const slashed = path.replace(/\\/g, "/").replace(/(.)\/+$/, "$1");
  return /^[a-z]:/i.test(slashed) ? slashed.toLowerCase() : slashed;
};

/** The innermost worktree `path` is in, or is itself. */
export function worktreeAt(worktrees: readonly WorktreeInfo[], path: string): WorktreeInfo | null {
  const inside = folderKey(path);
  let best: WorktreeInfo | null = null;
  for (const worktree of worktrees) {
    const root = folderKey(worktree.path);
    if (inside !== root && !inside.startsWith(`${root}/`)) continue;
    if (!best || root.length > folderKey(best.path).length) best = worktree;
  }
  return best;
}

/** How a worktree is called: its branch, or the commit it stands on. */
export const worktreeName = ({ branch, head }: Pick<WorktreeInfo, "branch" | "head">): string => branch ?? head.slice(0, 7);

const reading = new Map<string, Promise<void>>();

/** Reads the worktrees of a project again. A failure is kept in `failed`, and
 *  the list as it was. */
export function refreshWorktrees(project: string): Promise<void> {
  const pending = reading.get(project);
  if (pending) return pending;
  const task = ipc.gitWorktreeList(project).then(
    // A bare repository is listed too: nothing to look at there.
    (list) => useLooking.setState((s) => ({ lists: { ...s.lists, [project]: list.filter((worktree) => worktree.head !== "") }, failed: without(s.failed, project) })),
    (error: unknown) => {
      const reason = errorText(error);
      if (/NOT_A_REPO|not a git repository/i.test(reason)) useLooking.setState((s) => ({ lists: { ...s.lists, [project]: [] }, failed: without(s.failed, project) }));
      else useLooking.setState((s) => ({ failed: { ...s.failed, [project]: reason } }));
    },
  ).finally(() => reading.delete(project));
  reading.set(project, task);
  return task;
}

/** Lets the backend read a worktree of `project` that Kitsubi does not list yet.
 *  Asked once in each run. Rejects when git does not know it (any more). */
export async function openWorktree(project: string, path: string): Promise<void> {
  if (useLooking.getState().opened.has(path)) return;
  const { path: real } = await ipc.gitLookAtWorktree(project, path);
  useLooking.setState((s) => ({ opened: new Set([...s.opened, path, real]) }));
}

const isGone = (error: unknown) => /WORKTREE_(MISSING|NOT_LISTED)/.test(errorText(error));

function backHome(chat: string): void {
  const look = useLooking.getState().looks[chat];
  if (!look) return;
  saveLook(chat, null);
  useLooking.setState((s) => ({ gone: { ...s.gone, [chat]: look } }));
}

/** The last choice of each conversation still being opened. Its `chat` changes
 *  when the conversation gets another key meanwhile. */
const opening = new Map<string, { chat: string }>();

/** The user's choice; null is the folder of the conversation. Rejects when the
 *  worktree cannot be opened, and nothing changes. */
export async function lookAt(chat: string, project: string, path: string | null): Promise<void> {
  const mine = { chat };
  opening.set(chat, mine);
  try {
    let look: Look | null = null;
    if (path !== null) {
      const { path: real, branch } = await ipc.gitLookAtWorktree(project, path);
      useLooking.setState((s) => ({ opened: new Set(s.opened).add(real) }));
      look = { path: real, branch };
    }
    // Another choice was made meanwhile, or the conversation was closed.
    if (opening.get(mine.chat) !== mine) return;
    saveLook(mine.chat, look);
    useLooking.setState((s) => ({ gone: without(s.gone, mine.chat) }));
  } finally {
    if (opening.get(mine.chat) === mine) opening.delete(mine.chat);
  }
}

/** Reads the list again and makes sure what the conversation looks at is still
 *  there: if not, back to its own folder. */
export async function checkLook(chat: string, project: string): Promise<void> {
  if (isWeb) return;
  await refreshWorktrees(project);
  const look = useLooking.getState().looks[chat];
  if (!look) return;
  // Chosen something else, or moved to another conversation key, meanwhile.
  // By path: every save makes the other choices anew.
  const changed = () => useLooking.getState().looks[chat]?.path !== look.path;
  try {
    const { path, branch } = await ipc.gitLookAtWorktree(project, look.path);
    if (changed()) return;
    useLooking.setState((s) => (s.opened.has(path) ? s : { opened: new Set(s.opened).add(path) }));
    if (path !== look.path || branch !== look.branch) saveLook(chat, { path, branch });
  } catch (error) {
    if (changed()) return;
    if (isGone(error)) backHome(chat);
    else useLooking.setState((s) => ({ failed: { ...s.failed, [project]: errorText(error) } }));
  }
}

export const forgetGone = (chat: string) => useLooking.setState((s) => ({ gone: without(s.gone, chat) }));
export const dismissAgentWorktree = (chat: string, path: string) => useLooking.setState((s) => ({ dismissed: { ...s.dismissed, [chat]: path } }));

/** A new conversation got its session id, or another engine: the choice
 *  follows it, and the next new one starts from its own folder. */
export function carryLook(fromChat: string, toChat: string): void {
  if (!toChat || fromChat === toChat) return;
  const pending = opening.get(fromChat);
  if (pending) {
    opening.delete(fromChat);
    opening.set(toChat, pending);
    pending.chat = toChat;
  }
  const { looks, dismissed } = useLooking.getState();
  const look = looks[fromChat];
  if (look) {
    saveLook(fromChat, null);
    saveLook(toChat, look);
  }
  if (dismissed[fromChat]) useLooking.setState((s) => ({ dismissed: { ...without(s.dismissed, fromChat), [toChat]: dismissed[fromChat] } }));
}

/** A conversation never started was closed: the next new one of the same engine
 *  and project has the same key, and must start from its own folder. */
export function dropLook(chat: string): void {
  opening.delete(chat);
  if (useLooking.getState().looks[chat]) saveLook(chat, null);
  useLooking.setState((s) => ({ gone: without(s.gone, chat), dismissed: without(s.dismissed, chat) }));
}

/** The folder the panels show. Until a remembered worktree is opened again it
 *  is the conversation's own. */
export function useLookedFolder(chat: string | undefined, project: string | null): string | null {
  return useLooking((s) => {
    const look = chat === undefined || isWeb ? undefined : s.looks[chat];
    return look && s.opened.has(look.path) ? look.path : project;
  });
}
