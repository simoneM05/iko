import { hasPendingUserInput } from "./auto-compact-context";
import { toolKind, type ToolKind } from "./components/tool-line";
import type { RunPhaseKind } from "./run-activity";
import type { SessionState } from "./store/stream";

/**
 * What the running turn is doing, read from the chat itself: every engine
 * fills it the same way, so the line under the reply costs no question to the
 * host. The panel behind that line asks the host for the finer facts.
 */
export interface LivePhase {
  kind: Extract<
    RunPhaseKind,
    "retrying" | "compacting" | "awaiting_user" | "model_thinking" | "model_writing" | "subagents" | "tools" | "waiting_model"
  >;
  /** For "tools": the kind of the call that is running. */
  tool?: Exclude<ToolKind, "agent" | "thinking">;
  /** For "subagents": how many work. */
  agents?: number;
}

type Turn = Pick<SessionState, "messages" | "retry" | "compaction" | "tasks">;

export function livePhase({ messages, retry, compaction, tasks }: Turn): LivePhase {
  if (retry) return { kind: "retrying" };
  if (compaction) return { kind: "compacting" };
  if (hasPendingUserInput(messages)) return { kind: "awaiting_user" };
  const agents = Object.values(tasks ?? {})
    .filter((task) => task.type === "agent" && task.status === "running").length;

  // Only the calls at the end can still run: some engines never send a result,
  // and their old calls would seem to go on for ever.
  let calls = 0;
  let tool: LivePhase["tool"];
  let at = messages.length - 1;
  for (; at >= 0 && messages[at].role === "tool"; at -= 1) {
    if (messages[at].result != null) continue;
    const kind = toolKind(messages[at].text);
    if (kind === "agent") calls += 1;
    else if (kind !== "thinking") tool ??= kind;
  }
  if (tool) return { kind: "tools", tool };
  if (calls > 0) return { kind: "subagents", agents: Math.max(agents, calls) };

  const last = messages.at(-1);
  if (last?.live && last.role === "thinking") return { kind: "model_thinking" };
  if (last?.live && last.role === "assistant") return { kind: "model_writing" };
  return agents > 0 ? { kind: "subagents", agents } : { kind: "waiting_model" };
}

/** Phases in which silence means nothing: something else is at work, or we wait. */
export function expectsOutput(kind: LivePhase["kind"]): boolean {
  return kind === "waiting_model" || kind === "model_writing";
}
