import { parseEditArgs, countEditLines, type EditLineStat } from "./edit-line-stats.ts";
import { isSubagentToolLabel } from "./agent-task-steps.ts";
import type { ProcessItem, TimelineRow } from "./timeline-rows";

export type ToolKind = "thinking" | "edit" | "shell" | "read" | "search" | "web" | "agent" | "other";

/** One tool call as it was really made, ready to be written on one line. */
export interface ToolLine {
  kind: ToolKind;
  /** The tool's own name; empty for a shell command, which speaks for itself. */
  verb: string;
  /** The command, pattern or address, on one line. A file target is not here:
   *  it is the item's `path`. */
  text: string;
  /** What the engine said the command is for. */
  note?: string;
  stat: EditLineStat | null;
  failed: boolean;
}

/** Classify a tool-call label (tool name or shell command). */
export function toolKind(text: string): ToolKind {
  if (isSubagentToolLabel(text)) return "agent";
  const tokens = text.toLowerCase().split(/[^a-z_]+/).filter(Boolean);
  const has = (...names: string[]) => names.some((name) => tokens.includes(name));
  if (has("web_search", "websearch", "webfetch", "web", "fetch", "browse")) return "web";
  if (has("bash", "sh", "shell", "zsh", "terminal", "run_command")) return "shell";
  if (has("read", "cat", "view", "read_file", "open_file")) return "read";
  if (has("write", "edit", "multiedit", "notebookedit", "write_file", "edit_file", "search_replace", "str_replace_file", "strreplacefile", "apply_patch", "patch", "sed")) return "edit";
  if (has("grep", "glob", "rg", "find", "ls", "search", "search_files", "search_text", "list_directory", "list_files")) return "search";
  // Some engines (Codex) label a shell call with the command itself.
  return /\s/.test(text.trim()) ? "shell" : "other";
}

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

/** Long scripts are cut here: the row shows one line, the payload has it all. */
const MAX_LINE = 400;
const oneLine = (value: string) => value.slice(0, MAX_LINE).replace(/\s+/g, " ").trim();

/** Engines report a failure as a flag or, Claude, as the text of the result. */
function hasFailed(result: unknown): boolean {
  if (typeof result === "string") return /^(Exit code [1-9]|<tool_use_error>)/.test(result.trimStart());
  if (!result || typeof result !== "object") return false;
  const record = result as Record<string, unknown>;
  const exit = record.exit_code ?? record.exitCode;
  return Boolean(record.is_error || record.isError || (typeof exit === "number" && exit !== 0));
}

function shellCommand(item: ProcessItem): string | undefined {
  if (/\s/.test(item.text.trim())) return item.text.trim();
  const args = (item.args ?? {}) as Record<string, unknown>;
  return text(args.command) ?? text(args.cmd)
    ?? (Array.isArray(args.command) ? args.command.join(" ") : undefined);
}

function readLine(item: ProcessItem): ToolLine {
  const args = item.args && typeof item.args === "object" ? (item.args as Record<string, unknown>) : {};
  const kind = toolKind(item.text);
  const line: ToolLine = {
    kind,
    verb: item.text,
    text: "",
    note: text(args.description),
    stat: kind === "edit" && parseEditArgs(item.args) ? countEditLines(item.args) : null,
    failed: hasFailed(item.result),
  };
  if (kind === "shell") {
    const command = shellCommand(item);
    if (command) {
      line.verb = "";
      line.text = oneLine(command);
    }
  } else if (kind === "search") {
    const pattern = text(args.pattern) ?? text(args.query);
    if (pattern) line.text = oneLine(pattern);
  } else if (kind === "web") {
    line.text = oneLine(text(args.url) ?? text(args.query) ?? "");
  }
  return line;
}

const lines = new WeakMap<ProcessItem, ToolLine>();

/** Items are immutable and shared between renders, so each is read once. */
export function toolLine(item: ProcessItem): ToolLine {
  let line = lines.get(item);
  if (!line) {
    line = item.type === "thinking"
      ? { kind: "thinking", verb: "", text: "", stat: null, failed: false }
      : readLine(item);
    lines.set(item, line);
  }
  return line;
}

/** What gets copied from a command row. */
export function toolCommand(item: ProcessItem): string {
  const line = toolLine(item);
  if (line.kind === "shell") return shellCommand(item) ?? item.text;
  return [line.verb, line.text, item.path].filter(Boolean).join(" ");
}

export interface ProcessFacts {
  tools: number;
  agents: number;
  /** The kind that says most about the run, for its icon. */
  kind: ToolKind;
  /** The last call went wrong: an earlier failure was dealt with. */
  failed: boolean;
}

/** What a run is about, strongest first. */
const WEIGHT: ToolKind[] = ["agent", "edit", "shell", "web", "search", "read", "other", "thinking"];
const facts = new WeakMap<ProcessItem[], ProcessFacts>();

export function processFacts(row: Extract<TimelineRow, { kind: "process" }>): ProcessFacts {
  let fact = facts.get(row.items);
  if (!fact) {
    fact = { tools: 0, agents: 0, kind: "thinking", failed: false };
    for (const item of row.items) {
      const { kind, failed } = toolLine(item);
      if (kind === "thinking") continue;
      if (kind === "agent") fact.agents++;
      else fact.tools++;
      fact.failed = failed;
      if (WEIGHT.indexOf(kind) < WEIGHT.indexOf(fact.kind)) fact.kind = kind;
    }
    facts.set(row.items, fact);
  }
  return fact;
}
