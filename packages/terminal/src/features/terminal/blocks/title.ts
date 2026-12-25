import { useMemo } from "react";
import { createStore, useStore } from "zustand";
import { firstLine } from "./pass";
import { findTerminalSession, runningTerminals, type TerminalState } from "./session";

const NONE = createStore<Pick<TerminalState, "phase" | "blocks">>(() => ({ phase: "starting", blocks: [] }));

/** What a terminal is called: its running or last command, else its folder. */
function nameOf({ blocks }: Pick<TerminalState, "blocks">, workspacePath: string): string {
  const command = blocks[blocks.length - 1]?.command;
  return command ? firstLine(command) : folderName(workspacePath);
}

export function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export function terminalTitle(id: string, workspacePath: string): string {
  return nameOf(findTerminalSession(id)?.store.getState() ?? NONE.getState(), workspacePath);
}

/** Name of a terminal and whether a command is running in it. It never starts
 *  a shell; an id of null is no terminal. */
export function useTerminalTitle(id: string | null, workspacePath: string): { title: string; busy: boolean } {
  const store = useMemo(() => (id === null ? undefined : findTerminalSession(id)?.store) ?? NONE, [id]);
  const title = useStore(store, (s) => nameOf(s, workspacePath));
  const busy = useStore(store, (s) => s.phase === "running");
  return { title, busy };
}

/** Whether a command is running in any terminal of a project, shown or not. */
export function useCommandRunning(workspacePath: string | undefined): boolean {
  return useStore(runningTerminals, (running) => workspacePath !== undefined && Object.values(running).includes(workspacePath));
}
