import { describe, expect, it } from "vitest";
import type { Message } from "@thock/ipc";
import { livePhase } from "@thock/chat/features/chat/live-phase";

const row = (seq: number, role: string, text: string, more: Partial<Message> = {}): Message =>
  ({ seq, role, text, ts: null, ...more });
const turn = (messages: Message[], more = {}) =>
  livePhase({ messages, retry: null, compaction: null, tasks: undefined, ...more });
const agent = (id: string, status: "running" | "completed") =>
  ({ id, type: "agent" as const, status, runId: "r", startedAt: 1 });

describe("livePhase", () => {
  const ask = row(1, "user", "Fix it");

  it("waits for the model until it says something", () => {
    expect(turn([ask])).toEqual({ kind: "waiting_model" });
    expect(turn([ask, row(2, "tool", "Read", { result: "text" })])).toEqual({ kind: "waiting_model" });
  });

  it("tells thinking from writing", () => {
    expect(turn([ask, row(2, "thinking", "Hm", { live: true })]).kind).toBe("model_thinking");
    expect(turn([ask, row(2, "assistant", "So", { live: true })]).kind).toBe("model_writing");
  });

  it("names the call that is running, also among parallel ones", () => {
    expect(turn([ask, row(2, "tool", "Bash", { args: { command: "ls" } })])).toEqual({ kind: "tools", tool: "shell" });
    expect(turn([ask, row(2, "tool", "Edit"), row(3, "tool", "Read", { result: "x" })])).toEqual({ kind: "tools", tool: "edit" });
  });

  it("does not keep running the calls of an engine that sends no results", () => {
    expect(turn([ask, row(2, "tool", "Bash"), row(3, "assistant", "Done", { live: true })]).kind).toBe("model_writing");
  });

  it("counts the agents at work", () => {
    const tasks = { a: agent("a", "running"), b: agent("b", "running"), c: agent("c", "completed") };
    expect(turn([ask, row(2, "tool", "Task")], { tasks })).toEqual({ kind: "subagents", agents: 2 });
    expect(turn([ask, row(2, "tool", "Task")])).toEqual({ kind: "subagents", agents: 1 });
    // In the background, while the model writes: the model comes first.
    expect(turn([ask, row(2, "assistant", "Meanwhile", { live: true })], { tasks }).kind).toBe("model_writing");
    expect(turn([ask], { tasks })).toEqual({ kind: "subagents", agents: 2 });
  });

  it("puts what stops the turn before everything", () => {
    const parked = row(3, "question", "", {
      question: { requestId: "q", runId: "r", questions: [], status: "pending" },
    });
    expect(turn([ask, row(2, "tool", "Bash"), parked]).kind).toBe("awaiting_user");
    expect(turn([ask], { retry: { attempt: 1, max: 5, message: "" } }).kind).toBe("retrying");
    expect(turn([ask], { compaction: { automatic: true, startedAt: 1 } }).kind).toBe("compacting");
  });
});
