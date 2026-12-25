import { useTerminalStore } from "@thock/terminal/features/terminal/store";

/** Opening the terminal starts a shell when the project has none. Only the
 *  user's own actions call this: changing project must not start one. */
export function ensureShell(workspacePath: string | undefined) {
  const { tabsByWorkspace, newTab } = useTerminalStore.getState();
  if (workspacePath && !tabsByWorkspace[workspacePath]?.length) newTab(workspacePath);
}
