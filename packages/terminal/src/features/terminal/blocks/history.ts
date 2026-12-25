/**
 * The commands run in a project's terminals since the app started, newest last:
 * the arrows of the command box walk them and its grey suggestion comes from
 * them. In memory only; the shell's own history files are never read. What is
 * typed to a running program (a password, an answer) never gets here.
 */
const MAX = 200;
const byWorkspace = new Map<string, string[]>();

export function rememberCommand(workspacePath: string, command: string): void {
  if (!command) return;
  const list = (byWorkspace.get(workspacePath) ?? []).filter((old) => old !== command);
  list.push(command);
  byWorkspace.set(workspacePath, list.slice(-MAX));
}

export function commandHistory(workspacePath: string): readonly string[] {
  return byWorkspace.get(workspacePath) ?? [];
}

/** The end of the newest command that starts with `typed`; "" when none does. */
export function suggestion(workspacePath: string, typed: string): string {
  if (!typed.trim() || typed.includes("\n")) return "";
  const found = commandHistory(workspacePath).findLast(
    (command) => command.length > typed.length && command.startsWith(typed) && !command.includes("\n"),
  );
  return found ? found.slice(typed.length) : "";
}
