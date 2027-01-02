import { useEffect, useMemo, useRef } from "react";
import { ownerWorkspacePath } from "@thock/chat/features/chat/session-owner";
import { useChatStore } from "@thock/chat/features/chat/store";
import { useGitStore } from "@thock/git/features/git/store";
import type { Message, WorktreeInfo } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { checkLook, refreshWorktrees, useLooking, type Look } from "@thock/workbench/looking";
import { agentWorktree, worktreeCommands } from "./agent-worktree";

const NONE: readonly Message[] = [];
const NO_WORKTREES: readonly WorktreeInfo[] = [];

/** Where the results still awaited are: tools run a few at a time. */
const LAST = 20;
const finished = (messages: readonly Message[]) => messages.slice(-LAST).reduce((n, message) => n + (message.result != null ? 1 : 0), 0);

/** Changes when a message is added, a tool ends or the answer ends, not while it is written. */
const useSteps = (chat: string | undefined, on: boolean) =>
  useChatStore((s) => {
    const session = chat === undefined || !on ? undefined : s.bySession[chat];
    return session ? `${session.messages.length} ${finished(session.messages)} ${session.streaming}` : "";
  });
const messagesOf = (chat: string | undefined) => (chat === undefined ? NONE : (useChatStore.getState().bySession[chat]?.messages ?? NONE));

/**
 * Keeps what the panels look at true, with no timer: read when the
 * conversation is shown, when an answer ends, and after a command that adds or
 * removes a worktree. `on` is false while nothing shows it.
 */
export function useLookUpkeep(chat: string | undefined, project: string | undefined, looked: string | undefined, on: boolean): void {
  const active = on && !isWeb;
  const steps = useSteps(chat, active);
  const streaming = steps.endsWith("true");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `steps` stands for the messages.
  const commands = useMemo(() => (active ? worktreeCommands(messagesOf(chat)) : 0), [active, chat, steps]);
  useEffect(() => {
    if (active && chat !== undefined && project !== undefined) void checkLook(chat, project);
  }, [active, chat, project, streaming, commands]);
  // The conversation refreshes its own folder; this one is only looked at.
  const elsewhere = looked !== project ? looked : undefined;
  useEffect(() => {
    if (elsewhere !== undefined) void useGitStore.getState().refresh(elsewhere, true);
  }, [elsewhere, streaming]);
}

/** The worktree the agent of this conversation works in, if it is another one. */
export function useAgentWorktree(chat: string, project: string): WorktreeInfo | null {
  const worktrees = useLooking((s) => s.lists[project]) ?? NO_WORKTREES;
  const steps = useSteps(chat, worktrees.length > 1);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `steps` stands for the messages.
  return useMemo(() => agentWorktree(messagesOf(chat), project, worktrees), [chat, project, worktrees, steps]);
}

/** The project a folder is in: for a worktree, the one it was made from. */
function mainProject(folder: string): string | null {
  const { workspaces } = useChatStore.getState();
  const owner = workspaces.find(({ path }) => path === ownerWorkspacePath(folder, workspaces.map((workspace) => workspace.path)));
  return (workspaces.find(({ id }) => id === owner?.parentId) ?? owner)?.path ?? null;
}

/**
 * Which worktree the agent of each loaded conversation works in, whatever the
 * engine, also of those not shown. No timer: the list of a project is read
 * again after a command that changes it and when an answer ends.
 */
export function useAgentPlaces(): void {
  const steps = useChatStore((s) =>
    isWeb
      ? ""
      : Object.entries(s.bySession)
        .filter(([key, { messages }]) => !key.startsWith("new:") && messages.length > 0)
        .map(([key, { messages, streaming }]) => `${key}\t${messages.length} ${finished(messages)} ${streaming}`)
        .join("\n"),
  );
  const lists = useLooking((s) => s.lists);
  const before = useRef({ lists, seen: new Map<string, { step: string; commands: number }>() });
  useEffect(() => {
    const { seen } = before.current;
    const listsChanged = before.current.lists !== lists;
    before.current.lists = lists;
    if (!steps) return;
    const { bySession, sessions } = useChatStore.getState();
    const toRead = new Set<string>();
    const found: Record<string, Look | null> = {};
    for (const line of steps.split("\n")) {
      const [key, step] = line.split("\t") as [string, string];
      const last = seen.get(key);
      if (last?.step === step && !listsChanged) continue;
      const messages = bySession[key]?.messages;
      const session = sessions.find(({ engine, sessionId }) => `${engine}/${sessionId}` === key);
      const project = session && mainProject(session.workspacePath);
      // Not listed yet: looked at again at its next step.
      if (!messages || !session || !project) continue;
      if (last?.step !== step) {
        const commands = worktreeCommands(messages);
        const ended = last?.step.endsWith("true") && step.endsWith("false");
        if (commands > (last?.commands ?? 0) || ended) toRead.add(project);
        seen.set(key, { step, commands });
      }
      const list = lists[project];
      if (!list) continue;
      const at = agentWorktree(messages, session.workspacePath, list);
      found[key] = at && !at.isMain ? { path: at.path, branch: at.branch } : null;
    }
    const { agents } = useLooking.getState();
    const changed = Object.entries(found).filter(([key, at]) => agents[key]?.path !== at?.path || agents[key]?.branch !== at?.branch);
    if (changed.length > 0) {
      const next = Object.entries({ ...agents, ...Object.fromEntries(changed) }).filter((entry): entry is [string, Look] => entry[1] !== null);
      useLooking.setState({ agents: Object.fromEntries(next) });
    }
    for (const project of toRead) void refreshWorktrees(project);
  }, [steps, lists]);
  // One made or taken away from Kitsubi: what was read of its project is old.
  const listed = useChatStore((s) => s.workspaces.filter(({ kind }) => kind === "worktree").map(({ path }) => path).join("\n"));
  useEffect(() => {
    for (const project of Object.keys(useLooking.getState().lists)) void refreshWorktrees(project);
  }, [listed]);
}
