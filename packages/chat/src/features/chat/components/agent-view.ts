import type { AgentStep, TaskRun } from "../store/tasks";
import { extractSubagentTaskInfo } from "./agent-task-steps";
import type { ProcessItem } from "./timeline-rows";
import { toolLine } from "./tool-line";
import { executionResultOf } from "./ToolPayloadViewer";

/** One agent as its row and its panel show it, from what is known: the live
 *  report of the engine, or only the call that started it (history, engines
 *  that report nothing more). */
export interface AgentView {
  callId: string;
  name: string;
  status: TaskRun["status"];
  prompt?: string;
  result?: string;
  /** It goes on by itself and nothing here says how it is going. */
  detached: boolean;
  task?: TaskRun;
}

/** Claude answers a background start at once with this, not with a result. */
const LAUNCHED = /^Async agent launched/;

function resultOf(item: ProcessItem): string | undefined {
  // What follows is written for the model: how to resume the agent, its usage.
  return executionResultOf(item.result)?.text.split(/\n*agentId: /)[0].trim() || undefined;
}

export function agentOfItem(item: ProcessItem, task: TaskRun | undefined, live: boolean): AgentView {
  const args = (item.args ?? {}) as Record<string, unknown>;
  const info = extractSubagentTaskInfo({ seq: 0, role: "tool", ts: null, text: item.text, args: { ...args, subagent_type: undefined, name: undefined } });
  const result = resultOf(item);
  const detached = !task && LAUNCHED.test(result ?? "");
  return {
    callId: item.callId ?? "",
    name: task?.label || info.label,
    status: task?.status ?? (item.result != null ? (toolLine(item).failed ? "failed" : "completed") : live ? "running" : "completed"),
    prompt: task?.prompt ?? (typeof args.prompt === "string" ? args.prompt : info.detail),
    result: LAUNCHED.test(result ?? "") ? task?.summary : result ?? task?.summary,
    detached,
    task,
  };
}

export function agentOfTask(task: TaskRun): AgentView {
  return {
    callId: task.toolCallId ?? task.id,
    name: task.label || task.agentType || task.id,
    status: task.status,
    prompt: task.prompt,
    result: task.summary,
    detached: false,
    task,
  };
}

const items = new WeakMap<AgentStep, ProcessItem>();

/** A call of an agent, in the shape the chat draws calls in. */
export function itemOfStep(step: AgentStep & { type: "tool" }): ProcessItem {
  let item = items.get(step);
  if (!item) {
    const result = step.isError ? { stderr: String(executionResultOf(step.output)?.text ?? ""), isError: true } : step.output;
    item = { type: "tool", text: step.name, path: step.path, args: step.args, result, callId: step.id };
    items.set(step, item);
  }
  return item;
}

/** What it is doing now, in one line. */
export function agentActivity(agent: AgentView, steps: readonly AgentStep[] | undefined): string | undefined {
  if (agent.task?.activity) return agent.task.activity;
  const last = steps?.at(-1);
  if (!last) return undefined;
  if (last.type !== "tool") return last.text.trim().split("\n")[0];
  const line = toolLine(itemOfStep(last));
  return line.note ?? ([line.verb, line.text, last.path?.split(/[\\/]/).pop()].filter(Boolean).join(" "));
}
