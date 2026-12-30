import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineEventPayload } from "@thock/ipc/events";

vi.mock("@thock/ipc", () => ({
  ipc: {
    sendMessage: vi.fn(async () => ({ runId, sessionId: null })),
    interruptSession: vi.fn(async () => true),
    loadSessionPage: vi.fn(async () => ({ messages: [], nextBefore: null })),
    getAppSettings: vi.fn(async () => ({})),
    updateAppSettings: vi.fn(async () => {}),
    rescanSessions: vi.fn(async () => {}),
  },
}));
vi.mock("@thock/ipc/events", () => ({
  listenEngineEvents: vi.fn(async () => () => {}),
  listenSessionsChanged: vi.fn(async () => () => {}),
}));

// Node 26 ships a built-in `localStorage` that stays undefined unless the
// process was started with --localstorage-file, and it shadows the jsdom one.
// The store reads localStorage at import time, so shim it when it is missing.
if (!globalThis.localStorage) {
  const memory = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => memory.get(k) ?? null,
      setItem: (k: string, v: string) => void memory.set(k, String(v)),
      removeItem: (k: string) => void memory.delete(k),
      clear: () => memory.clear(),
    },
  });
}

const { ipc } = await import("@thock/ipc");
const { useChatStore } = await import("@thock/chat/features/chat/store");
const { handleEngineEvents } = await import("@thock/chat/features/chat/store/engine-events");
type EngineEventDeps = import("@thock/chat/features/chat/store/engine-events").EngineEventDeps;
const { sessionKey } = await import("@thock/chat/features/chat/store/persistence");
const { runRouting } = await import("@thock/chat/features/chat/store/stream");

const WS = "/tmp/ws";
const PENDING = sessionKey("codex", null, WS);
const NATIVE = sessionKey("codex", "tid-1", WS);
let runCounter = 0;
let runId: string;

function deps(): EngineEventDeps {
  return {
    set: useChatStore.setState,
    get: useChatStore.getState,
    drainQueue: () => {},
    markUnseenIfBackground: () => {},
    upsertSessionMeta: () => {},
  };
}

// The backend stamps the thread id onto every payload once thread.started
// lands, the session event that announces it included.
function ev(
  kind: EngineEventPayload["kind"],
  seq: number,
  data: unknown,
  sessionId: string | null = "tid-1",
): EngineEventPayload {
  return { runId, sessionId, engine: "codex", seq, kind, data };
}

function resetStore() {
  runId = `codex-settle-${++runCounter}`;
  localStorage.clear();
  vi.clearAllMocks();
  runRouting.clear();
  useChatStore.setState({
    openTabs: [],
    active: null,
    activeEngine: "codex",
    models: {},
    efforts: {},
    bySession: {},
    streamingByKey: {},
    unseen: {},
    drafts: {},
  });
}

describe("codex turn settling", () => {
  beforeEach(resetStore);

  it("handles an error before invoke resolves and before a native session id exists", async () => {
    useChatStore.getState().startNewChat(WS);
    vi.mocked(ipc.sendMessage).mockImplementationOnce(async (args) => {
      expect(args.runId).toBeTruthy();
      handleEngineEvents([{ ...ev("error", 1, "early failure", null), runId: args.runId! }], deps());
      return { runId: args.runId!, sessionId: null };
    });
    await useChatStore.getState().send("hello", []);
    const state = useChatStore.getState();
    expect(state.bySession[PENDING]?.error).toBe("early failure");
    expect(state.bySession[PENDING]?.streaming).toBe(false);
    expect(state.streamingByKey).toEqual({});
    expect(runRouting.size).toBe(0);
  });

  it("preserves fast final text and completion even without a native session id", async () => {
    useChatStore.getState().startNewChat(WS);
    vi.mocked(ipc.sendMessage).mockImplementationOnce(async (args) => {
      handleEngineEvents([
        { ...ev("message", 1, { role: "assistant", text: "中文 🧪 complete" }, null), runId: args.runId! },
        { ...ev("done", 2, { usage: null }, null), runId: args.runId! },
      ], deps());
      return { runId: args.runId!, sessionId: null };
    });
    await useChatStore.getState().send("hello", []);
    const state = useChatStore.getState();
    expect(state.bySession[PENDING]?.messages.at(-1)?.text).toBe("中文 🧪 complete");
    expect(state.bySession[PENDING]?.streaming).toBe(false);
    expect(state.streamingByKey).toEqual({});
    expect(runRouting.size).toBe(0);
  });

  it("a session announcement arriving after Stop cannot revive the pending conversation", async () => {
    useChatStore.getState().startNewChat(WS);
    const response = Promise.withResolvers<{ runId: string; sessionId: null }>();
    vi.mocked(ipc.sendMessage).mockReturnValueOnce(response.promise);
    const sending = useChatStore.getState().send("hello", []);
    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledTimes(1));
    const runId = vi.mocked(ipc.sendMessage).mock.calls.at(-1)![0].runId!;
    await useChatStore.getState().interrupt();
    handleEngineEvents([{ ...ev("session", 1, "tid-1"), runId }], deps());
    response.resolve({ runId, sessionId: null });
    await sending;
    expect(useChatStore.getState().bySession[PENDING]?.streaming).toBe(false);
    expect(useChatStore.getState().streamingByKey).toEqual({});
    expect(runRouting.size).toBe(0);
  });

  it("adopts a preassigned session after Stop and retries interruption without restarting it", async () => {
    useChatStore.getState().startNewChat(WS);
    const response = Promise.withResolvers<{ runId: string; sessionId: string }>();
    vi.mocked(ipc.sendMessage).mockReturnValueOnce(response.promise);
    const sending = useChatStore.getState().send("hello", []);
    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledTimes(1));
    const runId = vi.mocked(ipc.sendMessage).mock.calls.at(-1)![0].runId!;
    await useChatStore.getState().interrupt();
    response.resolve({ runId, sessionId: "tid-1" });
    await sending;
    expect(useChatStore.getState().active?.sessionId).toBe("tid-1");
    expect(useChatStore.getState().bySession[NATIVE]?.streaming).toBe(false);
    expect(useChatStore.getState().streamingByKey).toEqual({});
    expect(ipc.interruptSession).toHaveBeenCalledWith(runId);
    expect(ipc.interruptSession).not.toHaveBeenCalledWith("tid-1");
    expect(runRouting.size).toBe(0);
  });

  it("clears streaming once done lands after the run is routed", async () => {
    useChatStore.getState().startNewChat(WS);
    await useChatStore.getState().send("hello", []);

    handleEngineEvents(
      [
        ev("session", 1, "tid-1"),
        ev("message", 2, { role: "assistant", text: "hi there" }),
        ev("done", 3, { usage: null }),
      ],
      deps(),
    );

    const s = useChatStore.getState();
    expect(s.bySession[NATIVE]?.streaming).toBe(false);
    expect(s.streamingByKey[NATIVE]).toBeUndefined();
    expect(s.streamingByKey[PENDING]).toBeUndefined();
  });

  it("keeps the pending turn visible when events beat the send response", async () => {
    useChatStore.getState().startNewChat(WS);
    const response = Promise.withResolvers<{ runId: string; sessionId: null }>();
    vi.mocked(ipc.sendMessage).mockReturnValueOnce(response.promise);

    const inflight = useChatStore.getState().send("hello", []);
    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledTimes(1));

    // The engine can start streaming before the invoke promise resolves.
    handleEngineEvents(
      [
        ev("session", 1, "tid-1"),
        ev("message", 2, { role: "assistant", text: "hi there" }),
      ],
      deps(),
    );

    response.resolve({ runId, sessionId: null });
    await inflight;
    handleEngineEvents([ev("done", 3, { usage: null })], deps());

    const s = useChatStore.getState();
    expect(s.bySession[PENDING]).toBeUndefined();
    expect(s.bySession[NATIVE]?.streaming).toBe(false);
    expect(s.streamingByKey[PENDING]).toBeUndefined();
    expect((s.bySession[NATIVE]?.messages ?? []).some((m) => m.role === "user")).toBe(
      true,
    );
  });

  it("does not route a finished turn back to its pending key after send resolves", async () => {
    useChatStore.getState().startNewChat(WS);
    const response = Promise.withResolvers<{ runId: string; sessionId: null }>();
    vi.mocked(ipc.sendMessage).mockReturnValueOnce(response.promise);
    const sending = useChatStore.getState().send("hello", []);
    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledTimes(1));
    handleEngineEvents([
      ev("session", 1, "tid-1"),
      ev("message", 2, { role: "assistant", text: "complete" }),
      ev("done", 3, { usage: null }),
    ], deps());
    response.resolve({ runId, sessionId: null });
    await sending;
    expect(runRouting.has(runId)).toBe(false);
    handleEngineEvents([ev("warn", 4, "shutdown notice")], deps());
    expect(useChatStore.getState().bySession[PENDING]).toBeUndefined();
    expect(useChatStore.getState().streamingByKey).toEqual({});
  });
});

describe("a turn refused because nobody is signed in", () => {
  it.each([
    ["AuthRequired: 401 Unauthorized", 0],
    ["some other failure", 1],
  ])("%s: queued messages sent on %i times", (error, drains) => {
    resetStore();
    const drainQueue = vi.fn();
    handleEngineEvents([ev("session", 1, "tid-1"), ev("error", 2, error)], { ...deps(), drainQueue });
    expect(useChatStore.getState().bySession[NATIVE]?.error).toBe(error);
    expect(drainQueue).toHaveBeenCalledTimes(drains);
  });

  it("the queue stays parked and can be resumed, also with the card closed", () => {
    resetStore();
    const refuse = (queue: boolean) => {
      handleEngineEvents([ev("session", 1, "tid-1")], deps());
      if (queue) useChatStore.getState().queueMessage("next", [], { engine: "codex", sessionId: "tid-1", workspacePath: WS });
      handleEngineEvents([ev("error", 2, "AuthRequired: 401 Unauthorized")], deps());
      return useChatStore.getState().bySession[NATIVE];
    };
    expect(refuse(false)?.interrupted).toBe(false);
    resetStore();
    expect(refuse(true)).toMatchObject({ interrupted: true, streaming: false });
  });
});
