import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineEventPayload } from "@thock/ipc/events";

vi.mock("@thock/ipc", () => ({
  ipc: {
    sendMessage: vi.fn(async () => ({ runId: "r", sessionId: null })),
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

// Node ships a built-in `localStorage` that stays undefined unless the process
// was started with --localstorage-file, and it shadows the jsdom one. The store
// reads localStorage at import time, so shim it when it is missing.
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
const { EMPTY_SESSION, runRouting, routeRun } = await import("@thock/chat/features/chat/store/stream");

const WS = "/tmp/ws";
const PENDING = sessionKey("claude", null, WS);
const NATIVE = sessionKey("claude", "s-1", WS);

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

function ev(seq: number, sessionId: string | null = "s-1"): EngineEventPayload {
  return { runId, sessionId, engine: "claude", seq, kind: "session", data: "s-1" };
}

function resetStore() {
  runId = `composer-draft-${++runCounter}`;
  localStorage.clear();
  vi.clearAllMocks();
  runRouting.clear();
  useChatStore.setState({
    openTabs: [],
    active: null,
    activeEngine: "claude",
    models: {},
    efforts: {},
    bySession: {},
    streamingByKey: {},
    unseen: {},
    drafts: {},
  });
}

describe("composer draft survives session-key changes", () => {
  beforeEach(resetStore);

  it("keeps the text typed for the next turn when a running turn re-announces its session id", () => {
    // Existing session, turn in flight: the user is already typing the next
    // message while the CLI's `system/init` announcement is still on its way.
    const tab = { engine: "claude", sessionId: "s-1", workspacePath: WS };
    routeRun(runId, NATIVE);
    useChatStore.setState({
      openTabs: [tab],
      active: tab,
      bySession: { [NATIVE]: { ...EMPTY_SESSION, streaming: true } },
      streamingByKey: { [NATIVE]: true },
      drafts: { [NATIVE]: "next message, not sent yet" },
    });

    handleEngineEvents([ev(1)], deps());

    expect(useChatStore.getState().drafts[NATIVE]).toBe("next message, not sent yet");
  });

  it("does not merge an unrelated stale pending chat into the running session", () => {
    const tab = { engine: "claude", sessionId: "s-1", workspacePath: WS };
    routeRun(runId, NATIVE);
    useChatStore.setState({
      openTabs: [tab],
      active: tab,
      bySession: {
        // An aborted new chat in the same workspace that never adopted an id.
        [PENDING]: {
          ...EMPTY_SESSION,
          messages: [{ role: "user", text: "aborted", ts: "t", seq: 1 }],
          interrupted: true,
        },
        [NATIVE]: {
          ...EMPTY_SESSION,
          messages: [{ role: "user", text: "hello", ts: "t", seq: 1 }],
          streaming: true,
        },
      },
      streamingByKey: { [NATIVE]: true },
      drafts: { [PENDING]: "stale", [NATIVE]: "current" },
    });

    handleEngineEvents([ev(1)], deps());

    const state = useChatStore.getState();
    expect(state.bySession[NATIVE]?.messages.map((m) => m.text)).toEqual(["hello"]);
    expect(state.drafts[NATIVE]).toBe("current");
  });

  it("keeps text typed while a preassigned session id is being adopted", async () => {
    useChatStore.getState().startNewChat(WS);
    const response = Promise.withResolvers<{ runId: string; sessionId: string }>();
    vi.mocked(ipc.sendMessage).mockReturnValueOnce(response.promise);
    const sending = useChatStore.getState().send("hello", []);
    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledTimes(1));
    const runId = vi.mocked(ipc.sendMessage).mock.calls.at(-1)![0].runId!;
    // The user starts typing the next message while the CLI is still starting.
    useChatStore.getState().setDraft(PENDING, "next");
    response.resolve({ runId, sessionId: "s-1" });
    await sending;
    expect(useChatStore.getState().drafts[NATIVE]).toBe("next");
  });

  it("carries a pending-chat draft onto the adopted native key", () => {
    // Brand-new chat: the draft typed before the first send must follow the
    // session to its native key instead of being stranded on `new:`.
    const tab = { engine: "claude", sessionId: null, workspacePath: WS };
    routeRun(runId, PENDING);
    useChatStore.setState({
      openTabs: [tab],
      active: tab,
      bySession: { [PENDING]: { ...EMPTY_SESSION, streaming: true } },
      streamingByKey: { [PENDING]: true },
      drafts: { [PENDING]: "draft" },
    });

    handleEngineEvents([ev(1)], deps());

    const state = useChatStore.getState();
    expect(state.drafts[NATIVE]).toBe("draft");
    expect(state.drafts[PENDING]).toBeUndefined();
  });

  it("carries the typed draft when the picker retargets a pending chat", () => {
    // The composer chip switched a never-sent tab from Claude to Codex. The
    // active key changes with the tab, so the draft has to move with it —
    // otherwise the field reads back as "" and the user's text vanishes.
    const tab = { engine: "claude", sessionId: null, workspacePath: WS };
    useChatStore.setState({
      openTabs: [tab],
      active: tab,
      drafts: { [PENDING]: "draft not sent yet" },
    });

    useChatStore.getState().setActiveEngine("codex");

    const target = sessionKey("codex", null, WS);
    const state = useChatStore.getState();
    expect(state.active).toMatchObject({ engine: "codex", sessionId: null });
    expect(state.drafts[target]).toBe("draft not sent yet");
    expect(state.drafts[PENDING]).toBeUndefined();
  });

  it("does not let an empty draft on the destination tab wipe the typed text", () => {
    const tab = { engine: "claude", sessionId: null, workspacePath: WS };
    const destination = { engine: "codex", sessionId: null, workspacePath: WS };
    const target = sessionKey("codex", null, WS);
    useChatStore.setState({
      openTabs: [tab, destination],
      active: tab,
      // An empty string is “nothing typed”, not a draft worth keeping.
      drafts: { [PENDING]: "draft in progress", [target]: "" },
    });

    useChatStore.getState().setActiveEngine("codex");

    const state = useChatStore.getState();
    expect(state.active).toBe(destination);
    expect(state.drafts[target]).toBe("draft in progress");
  });

  it("keeps the draft when a native session's picker changes engine", () => {
    const tab = { engine: "claude", sessionId: "s-1", workspacePath: WS };
    useChatStore.setState({
      openTabs: [tab],
      active: tab,
      drafts: { [NATIVE]: "next message" },
    });

    useChatStore.getState().setActiveEngine("codex");

    expect(useChatStore.getState().drafts[NATIVE]).toBe("next message");
  });
});

describe("addToDraft", () => {
  const draft = () => useChatStore.getState().drafts[PENDING];
  beforeEach(() => useChatStore.setState({ drafts: {}, active: { engine: "claude", sessionId: null, workspacePath: WS } }));

  it("goes under what is already written, and only once", () => {
    useChatStore.getState().setDraft(PENDING, "Mine \n");
    useChatStore.getState().addToDraft("Issue #3");
    useChatStore.getState().addToDraft("Issue #3");
    expect(draft()).toBe("Mine\n\nIssue #3");
  });

  it("does nothing without a conversation", () => {
    useChatStore.setState({ active: null });
    useChatStore.getState().addToDraft("Issue #3");
    expect(useChatStore.getState().drafts).toEqual({});
  });
});
