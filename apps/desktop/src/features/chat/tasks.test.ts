import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineEventPayload, TaskPatch, TaskStepPayload } from "@thock/ipc/events";
import { sessionKey, useChatStore } from "@thock/chat/features/chat/store";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";
import { applyAgentStep, applyTaskPatch, taskList } from "@thock/chat/features/chat/store/tasks";

let deliver: ((events: EngineEventPayload[]) => void) | null = null;
vi.mock("@thock/ipc/events", () => ({
  listenEngineEvents: vi.fn(async (cb: (events: EngineEventPayload[]) => void) => {
    deliver = cb;
    return () => {};
  }),
  listenSessionsChanged: vi.fn(async () => () => {}),
}));
vi.mock("@thock/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@thock/ipc")>();
  return {
    ...actual,
    ipc: new Proxy({}, { get: (_, name) => vi.fn(async () => String(name).startsWith("list") ? [] : ({})) }),
  };
});

const START: TaskPatch = { id: "t1", toolCallId: "call-1", type: "agent", label: "Look around", status: "running" };

describe("task patches", () => {
  it("merges what moved and keeps the rest", () => {
    let tasks = applyTaskPatch(undefined, START, "run", 100);
    tasks = applyTaskPatch(tasks, { id: "t1", activity: "Reading", tokens: 5 }, "run", 200);
    expect(tasks!.t1).toMatchObject({ label: "Look around", activity: "Reading", tokens: 5, startedAt: 100, status: "running" });
  });

  it("does not bring an ended task back, whatever arrives late", () => {
    let tasks = applyTaskPatch(undefined, START, "run", 1);
    tasks = applyTaskPatch(tasks, { id: "t1", status: "stopped" }, "run", 2);
    tasks = applyTaskPatch(tasks, { id: "t1", status: "running", activity: "Still" }, "run", 3);
    expect(tasks!.t1.status).toBe("stopped");
  });

  it("ignores the end of a task it never saw start", () => {
    expect(applyTaskPatch(undefined, { id: "old", status: "completed" }, "run", 1)).toBeUndefined();
  });

  it("lists commands only when they run in the background, oldest first", () => {
    let tasks = applyTaskPatch(undefined, { id: "b", type: "shell", background: true }, "run", 20);
    tasks = applyTaskPatch(tasks, { id: "slow", type: "shell", background: false }, "run", 5);
    tasks = applyTaskPatch(tasks, { id: "a", type: "shell", background: true }, "run", 10);
    tasks = applyTaskPatch(tasks, START, "run", 1);
    expect(taskList(tasks, "shell").map((task) => task.id)).toEqual(["a", "b"]);
    expect(taskList(tasks, "agent").map((task) => task.id)).toEqual(["t1"]);
  });

  it("stays bounded", () => {
    let tasks: ReturnType<typeof applyTaskPatch>;
    for (let i = 0; i < 230; i++) tasks = applyTaskPatch(tasks, { id: `t${i}`, type: "agent" }, "run", i);
    expect(Object.keys(tasks!)).toHaveLength(200);
    expect(tasks!.t229).toBeDefined();
  });

  it("gives each result to its call, and drops one without a call", () => {
    const call: TaskStepPayload = { toolCallId: "c", step: { type: "tool", id: "x", name: "Read" } } as TaskStepPayload;
    let steps = applyAgentStep(undefined, call);
    steps = applyAgentStep(steps, { toolCallId: "c", result: { id: "x", output: "text", isError: false } } as TaskStepPayload);
    expect(steps!.c).toEqual([{ type: "tool", id: "x", name: "Read", output: "text", isError: false }]);
    expect(applyAgentStep(steps, { toolCallId: "c", result: { id: "?", output: "", isError: false } } as TaskStepPayload)).toBe(steps);
  });
});

describe("tasks after the turn that started them", () => {
  const KEY = sessionKey("claude", "s-1", "/ws");
  const TAB = { engine: "claude", sessionId: "s-1", workspacePath: "/ws" };
  const event = (kind: string, data: unknown) =>
    ({ runId: "run-1", sessionId: "s-1", engine: "claude", seq: 1, kind, data }) as EngineEventPayload;

  beforeAll(async () => { await useChatStore.getState().init(); });
  beforeEach(() => {
    useChatStore.setState({
      active: TAB,
      openTabs: [TAB],
      bySession: { [KEY]: { ...EMPTY_SESSION, streaming: true, turnStartedAt: 1, messages: [{ seq: 1, role: "user", text: "hi", ts: null }] } },
    });
  });

  it("keeps following an agent without reopening the turn", () => {
    deliver!([event("task", START)]);
    deliver!([event("done", { usage: null })]);
    expect(useChatStore.getState().bySession[KEY].streaming).toBe(false);
    deliver!([
      event("task", { id: "t1", activity: "Running tests" }),
      event("task_step", { toolCallId: "call-1", step: { type: "text", text: "Found it" } }),
    ]);
    const session = useChatStore.getState().bySession[KEY];
    expect(session.streaming).toBe(false);
    expect(session.tasks!.t1.activity).toBe("Running tests");
    expect(session.agentSteps!["call-1"]).toHaveLength(1);
    expect(session.messages).toHaveLength(1);
  });
});
