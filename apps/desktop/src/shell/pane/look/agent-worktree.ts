import { isEditToolLabel } from "@thock/chat/features/chat/components/agent-task-steps";
import type { Message, WorktreeInfo } from "@thock/ipc";
import { resolveFilePath } from "@thock/ipc/fileLinks";
import { worktreeAt } from "@thock/workbench/looking";

type ToolRow = Pick<Message, "role" | "text" | "path" | "args" | "result">;

/** The shell command of a tool call. Some engines label it with the command
 *  itself, the others hand it over as `command` or `cmd`. */
function commandOf({ text, args }: ToolRow): string {
  const { command, cmd } = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  const given = command ?? cmd;
  if (typeof given === "string") return given;
  if (Array.isArray(given)) return given.join(" ");
  return /\s/.test(text.trim()) && !text.includes("·") ? text : "";
}

/** Where a changed file is, also when it is written from the conversation's
 *  folder up (`../wt/fix/a.ts`). */
function changedFile(path: string, folder: string): string | null {
  let from = folder.replace(/\\/g, "/").replace(/\/+$/, "");
  let rest = path.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  while (rest.startsWith("../")) {
    from = from.slice(0, Math.max(0, from.lastIndexOf("/")));
    rest = rest.slice(3);
  }
  return resolveFilePath(rest, from);
}

const WORKTREE_COMMAND = /\bgit\b[^\n;&|]*\bworktree\s+(add|move|remove|prune|repair)\b/;

/** How many finished commands may have changed the list of the worktrees. */
export const worktreeCommands = (messages: readonly ToolRow[]): number =>
  messages.reduce((n, message) => n + (message.role === "tool" && message.result != null && WORKTREE_COMMAND.test(commandOf(message)) ? 1 : 0), 0);

/** The folder a shell tool was told to run in. */
function cwdOf({ args }: ToolRow): string | null {
  const given = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  for (const key of ["cwd", "workdir", "working_directory", "workingDirectory", "dir_path", "directory"]) {
    const value = given[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

const WORD = String.raw`"[^"]*"|'[^']*'|(?:\\ |[^\s;&|"'()<>])+`;
/** Where a command goes: `cd x`, `git -C x`, `git worktree add … x`. A folder
 *  only named (`ls x`, `cat x/a`) is not a folder it works in. */
const GOES = new RegExp(
  String.raw`(?:^|[;&|({"'\n]|-l?c\s)\s*(?:cd|pushd)\s+(?:--\s+)?(${WORD})` +
  String.raw`|\bgit\s+(?:-c\s+\S+\s+)*-C\s+(${WORD})` +
  String.raw`|\bworktree\s+add\b((?:\s+(?:${WORD}))+)`,
  "g",
);
const unquote = (word: string) => word.replace(/^(["'])(.*)\1$/, "$2").replace(/\\ /g, " ").replace(/\\/g, "/");

/** The folder in the words after `git worktree add`. */
function addedPath(words: string): string | null {
  const list = words.match(new RegExp(WORD, "g")) ?? [];
  for (let i = 0; i < list.length; i++) {
    if (/^(-b|-B|--reason)$/.test(list[i])) i++;
    else if (!list[i].startsWith("-")) return unquote(list[i]);
  }
  return null;
}

const isAbsolute = (path: string) => /^(\/|[A-Za-z]:\/)/.test(path);

/** `path` from `base`, with its `.` and `..` walked. */
function join(base: string, path: string): string {
  const parts: string[] = [];
  for (const part of (isAbsolute(path) ? path : `${base.replace(/\\/g, "/")}/${path}`).split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && (part !== "" || parts.length === 0)) parts.push(part);
  }
  return parts.join("/") || "/";
}

/** The worktree a command works in, the last one it goes to; null when it does
 *  not say. */
function workedIn(message: ToolRow, folder: string, worktrees: readonly WorktreeInfo[]): WorktreeInfo | null {
  const command = commandOf(message);
  if (!command) return null;
  const home = worktreeAt(worktrees, folder);
  // `~`: the home folder is not known here, the worktrees are inside it.
  const user = worktrees.map(({ path }) => /^(?:\/home|\/Users|[A-Za-z]:\/Users)\/[^/]+(?=\/)/.exec(path.replace(/\\/g, "/"))?.[0]).find(Boolean);
  const absolute = (path: string) => (user ? path.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, user) : path);

  const cwd = cwdOf(message);
  let base = cwd ? join(folder, absolute(cwd.replace(/\\/g, "/"))) : folder;
  // Some engines pass the folder of the conversation with every command: that
  // alone says nothing.
  const given = cwd ? worktreeAt(worktrees, base) : null;
  let last = given === home ? null : given;
  // Without it the shell may have been left anywhere by an earlier command: a
  // relative path that seems to lead home proves nothing.
  let sure = cwd !== null;
  for (const [, cd, inside, added] of command.matchAll(GOES)) {
    const word = added === undefined ? unquote(cd ?? inside) : addedPath(added);
    if (!word || word === "-") continue;
    const path = absolute(word);
    const from = join(base, path);
    const known = sure || isAbsolute(path);
    let at = worktreeAt(worktrees, from);
    if (added !== undefined && (!at || at === home) && !isAbsolute(path)) {
      // Added from a folder not known here: by its name, if only one has it.
      const name = from.slice(from.lastIndexOf("/") + 1);
      const called = worktrees.filter((worktree) => worktree !== home && worktree.path.replace(/\\/g, "/").endsWith(`/${name}`));
      at = called.length === 1 ? called[0] : null;
    }
    if (at && (at !== home || known)) last = at;
    if (cd !== undefined) {
      base = from;
      sure = known;
    }
  }
  return last;
}

/**
 * The worktree the agent of a conversation works in, from what it did, the
 * last thing first: a file it changed, or a command that goes to a folder.
 * Null when that is the conversation's own folder, or is not known. What is
 * read here is the same for every engine.
 */
export function agentWorktree(messages: readonly ToolRow[], folder: string, worktrees: readonly WorktreeInfo[]): WorktreeInfo | null {
  const home = worktreeAt(worktrees, folder);
  if (!worktrees.some((worktree) => worktree !== home && !worktree.prunable)) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role !== "tool") continue;
    let at: WorktreeInfo | null;
    if (isEditToolLabel(message.text)) {
      const path = message.path ? changedFile(message.path, folder) : null;
      // A file of no worktree (a note in /tmp) says nothing.
      at = path ? worktreeAt(worktrees, path) : null;
    } else at = workedIn(message, folder, worktrees);
    if (at) return at === home || at.prunable ? null : at;
  }
  return null;
}
