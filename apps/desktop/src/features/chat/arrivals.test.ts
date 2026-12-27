import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@thock/ipc";
import type { ArrivalPayload } from "@thock/ipc/events";
import { arrivalOf, arrivalPreview, isArrival, withArrival } from "@thock/chat/features/chat/arrivals";
import { useChatStore } from "@thock/chat/features/chat/store";
import { handleEngineEvents, settledRuns, type EngineEventDeps } from "@thock/chat/features/chat/store/engine-events";
import { sessionKey } from "@thock/chat/features/chat/store/persistence";
import { EMPTY_SESSION, runRouting } from "@thock/chat/features/chat/store/stream";

vi.mock("@thock/ipc", () => ({ ipc: { rescanSessions: vi.fn(async () => {}) } }));
vi.mock("@thock/ipc/events", () => ({
  listenEngineEvents: vi.fn(async () => () => {}),
  listenSessionsChanged: vi.fn(async () => () => {}),
}));

const row = (seq: number, role: string, text: string): Message => ({ seq, role, text, ts: null });
const report: ArrivalPayload = { kind: "agent", id: "a1", half: "report", text: "All good.", ts: "2026-12-27T10:00:00Z" };
const end: ArrivalPayload = { kind: "agent", id: "a1", half: "end", name: "Tests", status: "completed", text: "", ts: "2026-12-27T10:00:20Z" };

describe("arrivals", () => {
  it.each([["report first", report, end], ["end first", end, report]])("make one row of an agent's two notices: %s", (_, first, second) => {
    const talk = [row(1, "user", "Go"), row(2, "assistant", "Started")];
    const one = withArrival(talk, first);
    const both = withArrival([...one, row(4, "assistant", "Meanwhile")], second);
    expect(both.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
    expect(both[2].text).toBe("All good.");
    expect(arrivalOf(both[2])).toEqual({ kind: "agent", id: "a1", name: "Tests", status: "completed" });
    expect(both[2].ts).toBe(first.ts);
    // The row is whole: a second round of the same agent is another one.
    expect(withArrival(both, report)).toHaveLength(5);
  });

  it("keeps two agents, and two notices of the same kind, apart", () => {
    const other = withArrival(withArrival([], report), { ...end, id: "a2" });
    expect(other).toHaveLength(2);
    expect(withArrival(withArrival([], report), report)).toHaveLength(2);
  });

  it("shows the first line of a message and the last of what a command printed", () => {
    expect(arrivalPreview({ kind: "chat" }, "\n## **Prices** are `ready`\nMore below")).toBe("Prices are ready");
    expect(arrivalPreview({ kind: "command" }, "building\n# error: no such file\n---\n")).toBe("# error: no such file");
    expect(arrivalPreview({ kind: "agent" }, "")).toBe("");
  });
});

const KEY = sessionKey("claude", "S1", "/ws/a");

describe("an arrival during a turn", () => {
  beforeEach(() => {
    localStorage.clear();
    runRouting.clear();
    settledRuns.clear();
    useChatStore.setState({
      openTabs: [],
      active: null,
      unseen: {},
      bySession: { [KEY]: { ...EMPTY_SESSION, messages: [row(1, "user", "Go")] } },
      streamingByKey: {},
    });
  });
  const deps: EngineEventDeps = {
    set: useChatStore.setState,
    get: useChatStore.getState,
    drainQueue: () => {},
    markUnseenIfBackground: () => {},
    upsertSessionMeta: () => {},
  };
  let seq = 0;
  const emit = (kind: "delta" | "arrival" | "done", data: unknown) =>
    handleEngineEvents([{ runId: "r1", sessionId: "S1", engine: "claude", seq: ++seq, kind, data }], deps);

  it("goes after what was said until now and before the answer to it", () => {
    emit("delta", "First part.");
    emit("arrival", { kind: "chat", name: "Prices", text: "They changed.", ts: "2026-12-27T10:00:00Z" });
    emit("delta", "Second part.");
    emit("done", { code: 0, sessionId: "S1" });
    const { messages, streaming } = useChatStore.getState().bySession[KEY];
    expect(streaming).toBe(false);
    expect(messages.map((m) => (isArrival(m) ? `arrival: ${m.text}` : m.text))).toEqual(["Go", "First part.", "arrival: They changed.", "Second part."]);
    expect(new Set(messages.map((m) => m.seq)).size).toBe(4);
  });
});
