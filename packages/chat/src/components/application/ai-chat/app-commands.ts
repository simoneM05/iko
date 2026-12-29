import i18n from "@thock/i18n";
import type { SlashCommandEntry } from "@thock/ipc";
import { useSlashCommandStore } from "@thock/agents/features/skills/slash-commands";

/**
 * App-level commands: bare slash inputs thock handles itself instead of
 * sending to the engine. A few commands need thock's own session/panel state
 * (new session, MCP panel, /clear, /btw) or should stay local instead of
 * spending a turn (/compact); everything else — including engine built-ins and
 * plugin commands — is sent to the engine as typed.
 *
 * A workspace/global catalog entry of the same name always wins: the user
 * defined that command for the CLI, and the CLI expands it — the app
 * shortcut is only the fallback when no such command exists.
 */
export type AppCommand = "new" | "clear" | "mcp";

/** Bare input → catalog key. `/clear` starts a new session like `/new`, as in
 *  Claude Code, but in the tab it is typed in (split/store.ts). `/mcp` opens the app's MCP panel instead
 *  of being sent — the CLIs only run their own `/mcp` in interactive TUI
 *  mode, which is exactly what this launch path bypasses. These match the
 *  whole input; `/btw` and `/compact`, which take an argument, have a matcher
 *  of their own below. */
const APP_COMMAND_NAMES: Record<string, AppCommand> = {
  "/new": "new",
  "/clear": "clear",
  "/mcp": "mcp",
};

/** Whether a user-defined catalog command of this name shadows the app
 *  command: the user defined it for the CLI, and the CLI expands it. */
function shadowedByCatalog(
  name: string,
  workspacePath: string | null,
): boolean {
  if (!workspacePath) return false;
  const entries = useSlashCommandStore.getState().byRoot[workspacePath]?.entries;
  return Boolean(
    entries?.some(
      (entry) =>
        entry.kind === "command" &&
        entry.name.toLowerCase() === name.toLowerCase(),
    ),
  );
}

export function matchAppCommand(
  value: string,
  workspacePath: string | null,
): AppCommand | null {
  const name = value.trim();
  const command = APP_COMMAND_NAMES[name];
  if (!command) return null;
  if (shadowedByCatalog(name.slice(1), workspacePath)) return null;
  return command;
}

/** `/btw <question>`, the one app command with an argument: the question,
 *  "" when there is none, null when the input is something else. It is one in
 *  every chat, also where the engine cannot answer it (side-question.ts):
 *  sent as a message, it would enter the very chat it was meant to stay out of. */
export function matchSideQuestion(value: string, workspacePath: string | null): string | null {
  const match = /^\/btw(?:\s+([\s\S]*))?$/.exec(value.trim());
  if (!match || shadowedByCatalog("btw", workspacePath)) return null;
  return match[1] ?? "";
}

/** `/compact [what to keep]`, in every chat: what to keep, "" when nothing was
 *  said, null when the input is something else or the user has a command of
 *  their own with this name. */
export function matchCompact(value: string, workspacePath: string | null): string | null {
  const match = /^\/compact(?:\s+([\s\S]*))?$/.exec(value.trim());
  if (!match || shadowedByCatalog("compact", workspacePath)) return null;
  return match[1] ?? "";
}

/** Whether a catalog name collides with an app-intercepted command. The
 *  picker drops engine-advertised (`kind: "cli"`) rows for these names: the
 *  app handler owns the behavior, so showing both would offer two different
 *  `/clear`s. User-defined disk commands still shadow the app row through
 *  `matchAppCommands`, as before. */
export function isAppCommandName(name: string): boolean {
  const normalized = name.trim().replace(/^\//, "").toLowerCase();
  return normalized === "btw" || normalized === "compact" || Boolean(APP_COMMAND_NAMES[`/${normalized}`]);
}

/** The `/` picker's built-in group: one row per app-level command. Rows are
 *  frontend-injected (the backend catalog never emits kind "app"). */
export function appCommandEntries(engine?: string, canCompact = true): SlashCommandEntry[] {
  return [
    {
      name: "new",
      description: i18n.t("chat.slashAppNew"),
      source: "app",
      kind: "app",
    },
    {
      name: "clear",
      description: i18n.t("chat.slashAppClear"),
      source: "app",
      kind: "app",
    },
    ...(canCompact
      ? [{ name: "compact", description: i18n.t("chat.slashAppCompact"), source: "app", kind: "app" } satisfies SlashCommandEntry]
      : []),
    {
      name: "mcp",
      description: i18n.t("chat.slashAppMcp"),
      source: "app",
      kind: "app",
    },
    ...(engine === "claude"
      ? [{ name: "btw", description: i18n.t("chat.slashAppBtw"), source: "app", kind: "app" } satisfies SlashCommandEntry]
      : []),
  ];
}

/** App rows for a picker query: same contains-filter as the catalog, minus
 *  any name a user-defined catalog command claims (precedence parity with
 *  the submit interception). */
export function matchAppCommands(
  entries: SlashCommandEntry[] | undefined,
  query: string,
  engine?: string,
  canCompact = true,
): SlashCommandEntry[] {
  const q = query.trim().toLowerCase();
  return appCommandEntries(engine, canCompact).filter((entry) => {
    if (
      q &&
      !entry.name.toLowerCase().includes(q) &&
      !(entry.description ?? "").toLowerCase().includes(q)
    ) {
      return false;
    }
    return !entries?.some(
      (catalog) =>
        catalog.kind === "command" && catalog.name.toLowerCase() === entry.name,
    );
  });
}
