import { useEffect, useMemo } from "react";
import { useChatStore } from "@thock/chat/features/chat/store";
import { useGitStore } from "@thock/git/features/git/store";
import type { Message, WorktreeInfo } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { checkLook, useLooking } from "@thock/workbench/looking";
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
