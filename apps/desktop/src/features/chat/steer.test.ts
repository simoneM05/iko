import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineEventPayload } from "@thock/ipc/events";
import { ipc } from "@thock/ipc";
import { sessionKey, useChatStore } from "@thock/chat/features/chat/store";
import { listenSteerKeys } from "@thock/chat/features/chat/steer";
import { EMPTY_SESSION, runRouting } from "@thock/chat/features/chat/store/stream";

/** Captured by the mocked listener so a test can settle a turn the way the
 *  backend does: through the store's real wiring, queue drain included. */
let deliver: ((events: EngineEventPayload[]) => void) | null = null;

vi.mock("@thock/ipc", () => ({
  ipc: {
    listWorkspaces: vi.fn(async () => []),
    listPendingPlanReviews: vi.fn(async () => []),
    listSessions: vi.fn(async () => []),
    listArchivedSessions: vi.fn(async () => []),
    listEngines: vi.fn(async () => []),
    sendMessage: vi.fn(async () => ({ runId: `queued-run-${++runCounter}`, sessionId: null })),
    interruptSession: vi.fn(async () => true),
    steerSession: vi.fn(async () => {}),
    rememberSessionModel: vi.fn(async () => {}),
    loadSessionPage: vi.fn(async () => ({ messages: [], nextBefore: null })),
    getAppSettings: vi.fn(async () => ({})),
    updateAppSettings: vi.fn(async () => {}),
    rescanSessions: vi.fn(async () => {}),
    getCliConfig: vi.fn(async () => ({})),
  },
}));

vi.mock("@thock/ipc/events", () => ({
  listenEngineEvents: vi.fn(
    async (cb: (events: EngineEventPayload[]) => void) => {
      deliver = cb;
      return () => {};
    },
  ),
  listenSessionsChanged: vi.fn(async () => () => {}),
}));

const WS = "/tmp/ws";
const KEY = sessionKey("claude", "s-1", WS);
const TAB = { engine: "claude", sessionId: "s-1", workspacePath: WS };
let runCounter = 0;
let runId: string;

const store = () => useChatStore.getState();
const session = () => store().bySession[KEY]!;
const quiet = () => new Promise((resolve) => setTimeout(resolve, 60));
let seq = 0;
const emit = (...events: Array<[EngineEventPayload["kind"], unknown]>) =>
  deliver?.(events.map(([kind, data]) => ({ runId, sessionId: "s-1", engine: "claude", seq: ++seq, kind, data })));
const steered = () => vi.mocked(ipc.steerSession).mock.calls.map(([args]) => args);

describe("a queued message reaches the agent at work", () => {
  beforeAll(async () => {
    await store().init();
  });

  beforeEach(() => {
    runId = `steer-run-${++runCounter}`;
    vi.clearAllMocks();
    localStorage.clear();
    runRouting.clear();
    runRouting.set(runId, KEY);
    useChatStore.setState({
      streamingByKey: { [KEY]: true },
      active: TAB,
      activeEngine: "claude",
      openTabs: [TAB],
      models: { claude: "claude-sonnet-4" },
      bySession: {
        [KEY]: {
          ...EMPTY_SESSION,
          streaming: true,
          turnStartedAt: Date.now(),
          messages: [{ seq: 1, role: "user", text: "hi", ts: null }],
          queue: [
            { id: "q-1", text: "first", images: ["/tmp/ws/a.png"], queuedAt: 0 },
            { id: "q-2", text: "second", images: [], queuedAt: 1 },
          ],
        },
      },
    });
  });

  it("hands over the next one without stopping, and shows it where it was read", async () => {
    emit(["delta", "before "]);
    expect(await store().steerQueued()).toBe(true);
    expect(steered()).toEqual([expect.objectContaining({
      engine: "claude", sessionId: runId, prompt: "first", imagePaths: ["/tmp/ws/a.png"],
    })]);
    // Written is not read: it still waits.
    expect(session().queue.map((item) => item.text)).toEqual(["first", "second"]);
    emit(["delta", "it"], ["steered", { id: steered()[0]!.messageId }], ["delta", "after"]);
    await quiet();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(session().queue.map((item) => item.text)).toEqual(["second"]);
    expect(session().messages.map((m) => [m.role, m.text])).toEqual([
      ["user", "hi"], ["assistant", "before it"], ["user", "first"], ["assistant", "after"],
    ]);
    expect(session().streaming).toBe(true);
    expect(ipc.interruptSession).not.toHaveBeenCalled();
    expect(ipc.sendMessage).not.toHaveBeenCalled();
  });

  it("pressed twice, hands over two messages, each once", async () => {
    await Promise.all([store().steerQueued(), store().steerQueued(), store().steerQueued()]);
    expect(steered().map((args) => args.prompt)).toEqual(["first", "second"]);
  });

  it("a message the turn never read leaves after it, once", async () => {
    await store().steerQueued();
    emit(["done", { usage: null }]);
    await quiet();
    expect(vi.mocked(ipc.sendMessage).mock.calls.map(([args]) => (args as { prompt: string }).prompt)).toEqual(["first"]);
    expect(session().queue.map((item) => [item.text, item.steerId])).toEqual([["second", undefined]]);
  });

  it("a new message goes the way it was sent, past those that wait", async () => {
    store().queueMessage("read this", [], undefined, undefined, "steer");
    await quiet();
    expect(steered().map((args) => args.prompt)).toEqual(["read this"]);
    expect(ipc.interruptSession).not.toHaveBeenCalled();
    store().queueMessage("only wait", [], undefined, undefined, "queue");
    await quiet();
    expect(steered()).toHaveLength(1);
    expect(ipc.interruptSession).not.toHaveBeenCalled();
    store().queueMessage("drop it all", [], undefined, undefined, "stop");
    await quiet();
    expect(ipc.interruptSession).toHaveBeenCalled();
  });

  it("a stop keeps it in the queue", async () => {
    await store().steerQueued();
    await store().interrupt(TAB);
    await quiet();
    expect(session().queue.map((item) => [item.text, item.steerId])).toEqual([["first", undefined], ["second", undefined]]);
    expect(ipc.sendMessage).not.toHaveBeenCalled();
  });

  it("a turn that does not listen leaves it in its place", async () => {
    vi.mocked(ipc.steerSession).mockRejectedValueOnce(new Error("closed"));
    await store().steerQueued();
    expect(session().queue.map((item) => [item.text, item.steerId])).toEqual([["first", undefined], ["second", undefined]]);
  });

  it("another engine is never stopped by it", async () => {
    const tab = { ...TAB, engine: "codex" };
    const key = sessionKey("codex", "s-1", WS);
    useChatStore.setState((s) => ({ active: tab, openTabs: [tab], streamingByKey: { [key]: true }, bySession: { [key]: s.bySession[KEY]! } }));
    expect(await store().steerQueued()).toBe(false);
    expect(ipc.steerSession).not.toHaveBeenCalled();
    expect(ipc.interruptSession).not.toHaveBeenCalled();
  });
});

describe("Ctrl X then S", () => {
  let ready = true;
  const run = vi.fn();
  let stop: () => void;
  beforeEach(() => {
    ready = true;
    run.mockClear();
    document.body.innerHTML = '<div class="composer-editable" contenteditable="true" id="c"></div><textarea id="t"></textarea>';
    stop = listenSteerKeys(() => ready, run);
  });
  afterEach(() => stop());
  const press = (id: string, key: string, ctrlKey = false) => {
    const event = new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true });
    document.getElementById(id)!.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("works with Ctrl released or held, and types nothing", () => {
    press("c", "x", true);
    expect(press("c", "s")).toBe(true);
    press("c", "x", true);
    press("c", "Control", true);
    expect(press("c", "s", true)).toBe(true);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("leaves the keys alone anywhere else", () => {
    expect(press("c", "s")).toBe(false);
    // A terminal or an editor has its own Ctrl X.
    expect(press("t", "x", true)).toBe(false);
    expect(press("t", "s")).toBe(false);
    // Another key in between.
    press("c", "x", true);
    press("c", "a");
    expect(press("c", "s")).toBe(false);
    ready = false;
    expect(press("c", "x", true)).toBe(false);
    expect(press("c", "s")).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it("still cuts a selection", () => {
    const field = document.getElementById("c")!;
    field.textContent = "text";
    window.getSelection()!.selectAllChildren(field);
    expect(press("c", "x", true)).toBe(false);
    expect(press("c", "s")).toBe(false);
    window.getSelection()!.removeAllRanges();
  });
});
