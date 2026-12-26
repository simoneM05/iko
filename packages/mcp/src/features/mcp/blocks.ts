/**
 * What the MCP page draws: one tile per server the engine knows, with one
 * state each. Config, this app's checks and what the last session reported are
 * read together here, and only here.
 */
import { probeable, probeStateFor } from "./probe-store";
import type { McpConfigEntry, McpEngineInventory, McpProbeState, McpRuntimeEntry, McpToolDetail } from "./types";

export type BlockState = "auth" | "fail" | "approve" | "waiting" | "checking" | "ready" | "signedIn" | "onDemand" | "unknown" | "off";

export interface ServerBlock {
  id: string;
  name: string;
  state: BlockState;
  /** null: the engine brings it by itself (a claude.ai connector, a plugin). */
  entry: McpConfigEntry | null;
  tools: McpToolDetail[];
  /** May be more than `tools`, which a check cuts. */
  toolCount: number;
  /** Why it failed, in the server's words. */
  message: string | null;
}

export interface SignIns {
  /** Entries whose browser sign-in is under way. */
  waiting: Record<string, true>;
  /** Entry id → when a sign-in from here worked. */
  done: Record<string, number>;
}

/** Names alone say nothing about what a tool changes. */
const toolsOf = (names: string[], details?: McpToolDetail[]): McpToolDetail[] =>
  details?.length ? details : names.map((name) => ({ name, description: null, readOnly: null }));

const RUNTIME_AUTH = new Set(["needs-auth", "needs_auth"]);

function stateOf(
  entry: McpConfigEntry,
  probe: McpProbeState | null,
  checking: boolean,
  runtime: McpRuntimeEntry | undefined,
  seenAt: number,
  signIns: SignIns,
): BlockState {
  if (!entry.enabled) return "off";
  if (signIns.waiting[entry.id]) return "waiting";
  if (checking) return "checking";
  const status = probe?.result.status;
  if (status === "connected") return "ready";
  // The check has no access to the sign-in the CLI keeps: the CLI's own word,
  // or a sign-in done from here, is worth more than its "sign in first".
  if (status === "needs_auth" || (!status && RUNTIME_AUTH.has(runtime?.status ?? ""))) {
    if (runtime?.status === "connected") return "ready";
    const signedIn = signIns.done[entry.id] ?? 0;
    if (signedIn === 0) return "auth";
    return RUNTIME_AUTH.has(runtime?.status ?? "") && seenAt > signedIn ? "auth" : "signedIn";
  }
  if (status === "failed") return "fail";
  if (runtime?.status === "connected") return "ready";
  if (entry.workspaceFile && probeable(entry)) return "approve";
  return entry.launchMode === "onDemand" ? "onDemand" : "unknown";
}

function runtimeState(status: string | null): BlockState {
  if (status === "connected") return "ready";
  if (RUNTIME_AUTH.has(status ?? "")) return "auth";
  if (status === "failed") return "fail";
  return status === "disabled" ? "off" : "unknown";
}

/** Every server as a block, in a fixed order: a tile never moves because it was
 *  switched, checked or signed in. */
export function serverBlocks(
  engine: McpEngineInventory,
  results: Record<string, McpProbeState>,
  checking: Record<string, true>,
  signIns: SignIns,
): ServerBlock[] {
  const seen = engine.runtime.status === "ready" || engine.runtime.status === "session_ended" ? engine.runtime.entries : [];
  const seenAt = engine.runtime.collectedAt ?? 0;
  const configured = engine.config.entries.map((entry): ServerBlock => {
    const probe = probeStateFor(results, entry);
    const runtime = seen.find((item) => item.name === entry.name);
    const checked = probe?.result.status === "connected" ? probe.result : null;
    const state = stateOf(entry, probe, Boolean(checking[entry.id]), runtime, seenAt, signIns);
    return {
      id: entry.id,
      name: entry.name,
      state,
      entry,
      tools: checked ? toolsOf(checked.tools, checked.toolDetails) : toolsOf(runtime?.toolNames ?? [], runtime?.toolDetails),
      toolCount: checked?.toolCount ?? runtime?.toolNames.length ?? 0,
      message: state === "fail" ? (probe?.result.message ?? null) : null,
    };
  });
  const names = new Set(engine.config.entries.map((entry) => entry.name));
  const own = seen
    .filter((item) => !names.has(item.name))
    .map((item): ServerBlock => ({
      id: `runtime:${item.name}`,
      name: item.name,
      state: runtimeState(item.status),
      entry: null,
      tools: toolsOf(item.toolNames, item.toolDetails),
      toolCount: item.toolNames.length,
      message: null,
    }));
  return [...configured, ...own];
}

/** One line of the "add" field: an address, or a command with its arguments
 *  (quotes keep spaces together). */
export function parseServerLine(line: string): { url: string } | { command: string; args: string[] } | null {
  const text = line.trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) {
    try {
      return { url: new URL(text).href };
    } catch {
      return null;
    }
  }
  const words = [...text.matchAll(/(?:[^\s"']|"[^"]*"|'[^']*')+/g)].map(([word]) => word.replace(/"([^"]*)"|'([^']*)'/g, "$1$2"));
  // An open quote would silently lose a piece of the command.
  if (words.length === 0 || text.replace(/"[^"]*"|'[^']*'/g, "").match(/["']/)) return null;
  return { command: words[0], args: words.slice(1) };
}

/** A name the CLIs accept, not used yet. */
export function serverName(target: NonNullable<ReturnType<typeof parseServerLine>>, taken: readonly string[]): string {
  let raw: string;
  if ("url" in target) {
    const parts = new URL(target.url).hostname.split(".").filter((part) => !["www", "mcp", "api"].includes(part));
    raw = parts[0] ?? "server";
  } else {
    // `npx -y @scope/mcp-server-name@latest`: the package says more than npx.
    const runner = /^(npx|bunx|uvx|pnpx|node|python3?|deno)$/.test(target.command.split(/[\\/]/).pop() ?? "");
    const word = (runner && target.args.find((arg) => !arg.startsWith("-"))) || target.command;
    raw = word.replace(/(.)@[^@/]*$/, "$1").split(/[\\/]/).pop() ?? "server";
  }
  const base = raw.replace(/\.[a-z]+$/i, "").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "server";
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base}-${n}`;
  return name;
}
