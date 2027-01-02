import { useLooking } from "@thock/workbench/looking";
import { useChatStore, type ActiveSession } from "./store";

/** The copy a chat works in, or the one its agent went to; undefined when it
 *  is in the folder of the project. */
export function useCopy(active: ActiveSession | null): string | undefined {
  const went = useLooking((s) => (active?.sessionId ? s.agents[`${active.engine}/${active.sessionId}`]?.path : undefined));
  return useChatStore((s) => went ?? s.workspaces.find(({ path, kind }) => kind === "worktree" && path === active?.workspacePath)?.path);
}

/** Where the work of a chat is. */
export function useWorkFolder(active: ActiveSession | null): string | undefined {
  return useCopy(active) ?? active?.workspacePath;
}
