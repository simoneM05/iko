import { create } from "zustand";
import type { TFunction } from "i18next";
import type { Workspace } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { useGitStore } from "@thock/git/features/git/store";
import { defaultWorktreePath, randomBranchSuffix, slugifyTitle } from "@thock/git/features/worktree/pr-input";
import { failureReason } from "@thock/git/features/worktree/WorktreeProgressRow";
import { useWorktreeStore, type PendingCreation } from "@thock/git/features/worktree/store";
import { carryLook, folderKey } from "@thock/workbench/looking";
import { migrateSingleUse } from "./single-use";
import { useSplitStore } from "./split/store";
import { sessionKey, useChatStore, type ActiveSession } from "./store";
import { moveComposerState } from "./store/attachments";

/** The copies being made for a chat not sent yet, by the folder it was opened
 *  in: the creation, or nothing until git has said where it starts from. */
interface NewWorktreeStore {
  making: Record<string, string>;
}

export const useNewWorktree = create<NewWorktreeStore>(() => ({ making: {} }));

const without = (record: Record<string, string>, key: string) => {
  const { [key]: _, ...rest } = record;
  return rest;
};

/** What a new copy starts from: the main branch, as the remote has it. */
const mainBranch = (names: readonly string[], current: string) =>
  ["origin/main", "origin/master", "main", "master"].find((name) => names.includes(name)) ?? current;

type Chats = Pick<ReturnType<typeof useChatStore.getState>, "workspaces" | "sessions" | "openTabs" | "streamingByKey">;

/** The project of a chat not sent yet that will work apart, in a copy of its
 *  own: another chat of the project is working. Null when it works in its
 *  folder, as one opened in a worktree does: that is where it was wanted. */
function projectToCopy({ workspaces, sessions, openTabs, streamingByKey }: Chats, chat: ActiveSession): Workspace | null {
  if (chat.sessionId !== null || isWeb) return null;
  const project = workspaces.find(({ path }) => path === chat.workspacePath);
  if (!project || project.kind === "worktree" || Object.keys(streamingByKey).length === 0) return null;
  const own = new Set(workspaces.filter(({ id, parentId }) => id === project.id || parentId === project.id).map(({ path }) => path));
  return [...openTabs, ...sessions].some((each) => own.has(each.workspacePath) && streamingByKey[keyOf(each)]) ? project : null;
}

/** The branch the copy of a new chat will start from; null when it will work in
 *  its folder. Only a folder git knows can be copied. */
export function useApart(chat: ActiveSession | null): string | null {
  const apart = useChatStore((s) => chat !== null && projectToCopy(s, chat) !== null);
  const current = useGitStore((s) => (chat ? s.statusByWorkspace[chat.workspacePath]?.branch : undefined));
  const branches = useGitStore((s) => (chat ? s.branchesByWorkspace[chat.workspacePath] : undefined));
  if (!apart || !current) return null;
  return mainBranch((branches ?? []).map(({ name }) => name), current).replace(/^origin\//, "");
}

const keyOf = (chat: Pick<ActiveSession, "engine" | "sessionId" | "workspacePath">) => sessionKey(chat.engine, chat.sessionId, chat.workspacePath);

/** A chat not sent yet goes to work in another folder, with what is written in
 *  it. Returns it as it is there. */
export function moveDraft(from: ActiveSession, workspacePath: string): ActiveSession {
  const to = { ...from, workspacePath };
  const [fromKey, toKey] = [keyOf(from), keyOf(to)];
  if (fromKey === toKey) return to;
  const shown = useChatStore.getState().active;
  useChatStore.setState((s) => {
    const { [fromKey]: written = "", ...drafts } = s.drafts;
    // One not sent yet may be open there already: nothing written is lost.
    const both = [drafts[toKey], written].filter((text) => text?.trim()).join("\n\n");
    const { [fromKey]: _, ...bySession } = s.bySession;
    return { drafts: { ...drafts, [toKey]: both }, bySession, ...moveComposerState(s, fromKey, toKey) };
  });
  migrateSingleUse(fromKey, toKey);
  carryLook(fromKey, toKey);
  useSplitStore.getState().swapTab(from, to);
  // The user may be reading another chat meanwhile: it stays in front.
  if (shown && keyOf(shown) !== fromKey) useSplitStore.getState().activateTab(keyOf(shown));
  return to;
}

/** The branch of a worktree, named after the first words of the message. */
export const branchFor = (message: string) =>
  `${slugifyTitle(message.normalize("NFD").replace(/[\u0300-\u036f]/g, "")) || "worktree"}-${randomBranchSuffix()}`;

/** Ends when git has made it (null), or has not. */
const finished = (id: string) =>
  new Promise<PendingCreation | null>((resolve) => {
    const look = () => {
      const one = useWorktreeStore.getState().pending.find(({ creationId }) => creationId === id);
      if (one && one.stage !== "failed" && one.stage !== "canceled") return;
      stop();
      resolve(one ?? null);
    };
    const stop = useWorktreeStore.subscribe(look);
    look();
  });

/**
 * The first message of a chat that works apart: makes its copy, takes the chat
 * there and then `deliver`s. False when the chat works in its folder. Until
 * then the message stays in the field, and stays there on a failure.
 */
export function sendInNewWorktree(chat: ActiveSession, message: string, t: TFunction, deliver: (chat: ActiveSession) => void): boolean {
  const folder = chat.workspacePath;
  if (chat.sessionId !== null) return false;
  if (useNewWorktree.getState().making[folder] !== undefined) return true;
  const current = useGitStore.getState().statusByWorkspace[folder]?.branch;
  const project = current ? projectToCopy(useChatStore.getState(), chat) : null;
  if (!current || !project) return false;
  const making = (id: string) => useNewWorktree.setState((s) => ({ making: { ...s.making, [folder]: id } }));
  making("");
  const key = keyOf(chat);
  void (async () => {
    try {
      await useGitStore.getState().loadBranches(folder).catch(() => undefined);
      const names = (useGitStore.getState().branchesByWorkspace[folder] ?? []).map(({ name }) => name);
      const branch = branchFor(message);
      const path = defaultWorktreePath(project.path, branch);
      const id = useWorktreeStore.getState().start(
        { repoPath: project.path, parentWorkspaceId: project.id, branch, worktreePath: path, baseRef: mainBranch(names, current), prNumber: null, prTitle: null, prUrl: null, existingBranch: false },
        { parentPath: project.path, openSessionAfter: false },
      );
      making(id);
      const failed = await finished(id);
      if (failed) {
        useWorktreeStore.getState().dismiss(id);
        if (failed.stage !== "canceled") useChatStore.getState().showSessionError(key, failureReason(t, failed));
        return;
      }
      await useChatStore.getState().refreshWorkspaces();
      // Closed meanwhile: the copy is there, nobody waits for an answer.
      const tab = useChatStore.getState().openTabs.find((each) => each.sessionId === null && keyOf(each) === key);
      if (!tab) return;
      const made = useChatStore.getState().workspaces.find((each) => folderKey(each.path) === folderKey(path))?.path ?? path;
      deliver({ ...tab, workspacePath: made });
    } finally {
      useNewWorktree.setState((s) => ({ making: without(s.making, folder) }));
    }
  })();
  return true;
}
