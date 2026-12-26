import type { EngineEventPayload, TaskPatch, TaskStep, TaskStepPayload } from "@thock/ipc/events";
import type { SessionState } from "./stream";

/** A sub-agent or a background command, as the engine reports it live. */
export interface TaskRun extends Omit<TaskPatch, "status"> {
  status: NonNullable<TaskPatch["status"]>;
  /** Run that owns it: stopping it and reading its output go through the run. */
  runId: string;
  startedAt: number;
}

/** What an agent did, in order; a call carries its own result once it has one. */
export type AgentStep = TaskStep & { output?: unknown; isError?: boolean };

export type TaskState = Pick<SessionState, "tasks" | "agentSteps">;

/** A chat keeps its latest tasks and the latest steps of each agent. */
const MAX_TASKS = 200;
const MAX_STEPS = 400;

function latest<T>(record: Record<string, T>, max: number): Record<string, T> {
  const keys = Object.keys(record);
  if (keys.length <= max) return record;
  return Object.fromEntries(keys.slice(keys.length - max).map((key) => [key, record[key]]));
}

/** Absent fields are unchanged: the engine sends only what moved. */
export function applyTaskPatch(
  tasks: Record<string, TaskRun> | undefined,
  patch: TaskPatch,
  runId: string,
  now: number,
): Record<string, TaskRun> | undefined {
  const known = tasks?.[patch.id];
  // A resumed chat can hear the end of a task it never saw start.
  if (!known && !patch.type) return tasks;
  const fields = Object.fromEntries(Object.entries(patch).filter(([, value]) => value != null));
  const next: TaskRun = { status: "running", startedAt: now, ...known, ...fields, id: patch.id, runId };
  // A late progress report does not revive what has ended.
  if (known && known.status !== "running" && next.status === "running") next.status = known.status;
  return latest({ ...tasks, [patch.id]: next }, MAX_TASKS);
}

export function applyAgentStep(
  all: Record<string, AgentStep[]> | undefined,
  payload: TaskStepPayload,
): Record<string, AgentStep[]> | undefined {
  const steps = all?.[payload.toolCallId] ?? [];
  if (payload.step) {
    return latest({ ...all, [payload.toolCallId]: [...steps, payload.step].slice(-MAX_STEPS) }, MAX_TASKS);
  }
  const { id, output, isError } = payload.result;
  const at = steps.findLastIndex((step) => step.type === "tool" && step.id === id);
  if (at < 0) return all;
  const next = steps.slice();
  next[at] = { ...next[at], output, isError };
  return { ...all, [payload.toolCallId]: next };
}

export function applyTaskEvent(state: TaskState, event: EngineEventPayload, now = Date.now()): Partial<SessionState> {
  if (event.kind === "task") {
    return { tasks: applyTaskPatch(state.tasks, event.data as TaskPatch, event.runId, now) };
  }
  return { agentSteps: applyAgentStep(state.agentSteps, event.data as TaskStepPayload) };
}

const NONE: TaskRun[] = [];
/** Oldest first. Commands are listed only when they run in the background: the
 *  others are a step of the chat already. */
export function taskList(tasks: Record<string, TaskRun> | undefined, type: "agent" | "shell"): TaskRun[] {
  if (!tasks) return NONE;
  const list = Object.values(tasks).filter((task) => task.type === type && (type === "agent" || task.background));
  return list.length ? list.sort((a, b) => a.startedAt - b.startedAt) : NONE;
}
