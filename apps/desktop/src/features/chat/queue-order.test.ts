import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineEventPayload } from "@thock/ipc/events";
import { ipc } from "@thock/ipc";
import { sessionKey, useChatStore } from "@thock/chat/features/chat/store";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";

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

/** Deliver a terminal event; sending may still wait on asynchronous plugin
 * preparation, so positive send assertions wait for the IPC boundary. */
async function settle(kind: "done" | "error") {
  deliver?.([
    {
      runId,
      sessionId: "s-1",
      engine: "claude",
      seq: 9,
      kind,
      data: kind === "done" ? { usage: null } : "400 upstream rejected the request",
    },
  ]);
  await Promise.resolve();
}

function queueOf(key = KEY) {
  return useChatStore.getState().bySession[key]?.queue ?? [];
}

describe("the queue keeps its order and never waits for nothing", () => {
  // The store wires `drainQueue` into the engine listener once, at init.
  beforeAll(async () => {
    await useChatStore.getState().init();
  });

  beforeEach(() => {
    runId = `queue-run-${++runCounter}`;
    vi.clearAllMocks();
    localStorage.clear();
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
          queue: [{ id: "q-1", text: "continue", images: [], queuedAt: 0 }],
        },
      },
    });
  });

  const quiet = () => new Promise((resolve) => setTimeout(resolve, 60));
  const store = () => useChatStore.getState();
  const sent = () => vi.mocked(ipc.sendMessage).mock.calls.map(([args]) => (args as { prompt: string }).prompt);
  /** End the turn of the last message sent. */
  const endLast = async () => {
    ({ runId } = (await vi.mocked(ipc.sendMessage).mock.results.at(-1)!.value) as { runId: string });
    await settle("done");
    await quiet();
  };

  it("a message being changed holds its place: nothing overtakes it", async () => {
    store().queueMessage("second", [], TAB);
    store().editQueued("q-1", "continue");
    await settle("done");
    await quiet();
    expect(sent()).toEqual([]);
    expect(queueOf().map((item) => item.text)).toEqual(["continue", "second"]);
    // Saved while the chat is idle, it leaves at once, changed.
    store().rewriteQueued("q-1", "continue, slowly");
    await quiet();
    expect(sent()).toEqual(["continue, slowly"]);
    await endLast();
    expect(sent()).toEqual(["continue, slowly", "second"]);
  });

  it("giving up a change lets the message go as it was", async () => {
    store().editQueued("q-1", "contin");
    await settle("done");
    await quiet();
    expect(sent()).toEqual([]);
    store().editQueued("q-1", null);
    await quiet();
    expect(sent()).toEqual(["continue"]);
  });

  it("a message emptied while changing it leaves the queue", async () => {
    store().editQueued("q-1", "");
    store().rewriteQueued("q-1", "  ");
    expect(queueOf()).toEqual([]);
    // One that is gone is not held or brought back.
    store().editQueued("q-1", "again");
    store().rewriteQueued("q-1", "again");
    expect(queueOf()).toEqual([]);
  });

  it("a change does not wake a queue parked by a stop", async () => {
    await store().interrupt(TAB);
    store().editQueued("q-1", "continue");
    store().rewriteQueued("q-1", "changed");
    await quiet();
    expect(sent()).toEqual([]);
    expect(queueOf()[0].text).toBe("changed");
  });

  it("a stop parks the queue; a new prompt goes behind it", async () => {
    await store().interrupt(TAB);
    await quiet();
    expect(sent()).toEqual([]);
    await store().send("new", [], undefined, TAB);
    await quiet();
    expect(sent()).toEqual(["continue"]);
    await endLast();
    expect(sent()).toEqual(["continue", "new"]);
    expect(queueOf()).toEqual([]);
  });

  it("Resume lets a parked queue go on, one message per turn", async () => {
    store().queueMessage("second", [], TAB);
    await store().interrupt(TAB);
    store().resumeQueue(KEY);
    await quiet();
    expect(sent()).toEqual(["continue"]);
    await endLast();
    expect(sent()).toEqual(["continue", "second"]);
  });

  it("the late last event of a stopped turn neither sends nor hides the stop", async () => {
    await settle("done");
    vi.clearAllMocks();
    useChatStore.setState((s) => ({ bySession: { ...s.bySession, [KEY]: { ...s.bySession[KEY], streaming: true, interrupted: true, queue: [{ id: "q", text: "x", images: [], queuedAt: 0 }] } } }));
    runId = `late-${++runCounter}`;
    await settle("done");
    await quiet();
    expect(sent()).toEqual([]);
    expect(store().bySession[KEY].interrupted).toBe(true);
  });

  it("a message queued just after the turn ended leaves at once", async () => {
    store().clearQueue(KEY);
    await settle("done");
    store().queueMessage("late", [], TAB);
    await quiet();
    expect(sent()).toEqual(["late"]);
    expect(queueOf()).toEqual([]);
  });

  it("a turn that ended with its tab closed: the queue leaves when it opens again", async () => {
    useChatStore.setState({ openTabs: [], active: null });
    await settle("done");
    await quiet();
    expect(sent()).toEqual([]);
    useChatStore.setState({ openTabs: [TAB], active: TAB });
    await quiet();
    expect(sent()).toEqual(["continue"]);
  });

  it("a CLI that died without a last event does not hold the queue", async () => {
    useChatStore.setState((s) => ({ streamingByKey: {}, bySession: { ...s.bySession, [KEY]: { ...s.bySession[KEY], streaming: false } } }));
    await quiet();
    expect(sent()).toEqual(["continue"]);
  });

  it("two prompts in a row leave one at a time, in order", async () => {
    await settle("done");
    await quiet();
    store().queueMessage("b", [], TAB);
    store().queueMessage("c", [], TAB);
    await endLast();
    await endLast();
    expect(sent()).toEqual(["continue", "b", "c"]);
  });
});
