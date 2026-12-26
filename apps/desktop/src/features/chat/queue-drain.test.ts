import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineEventPayload } from "@thock/ipc/events";
import { ipc } from "@thock/ipc";
import { sessionKey, useChatStore } from "@thock/chat/features/chat/store";
import { EMPTY_SESSION, runRouting } from "@thock/chat/features/chat/store/stream";
import { settleOrphanedRuns } from "@thock/chat/features/chat/store/engine-events";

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
async function settle(kind: "done" | "error", interrupted = false) {
  useChatStore.setState((s) => ({
    bySession: {
      ...s.bySession,
      [KEY]: { ...s.bySession[KEY], interrupted },
    },
  }));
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

describe("queued messages after a turn settles", () => {
  // The store wires `drainQueue` into the engine listener once, at init.
  beforeAll(async () => {
    await useChatStore.getState().init();
  });

  beforeEach(() => {
    runId = `queue-run-${++runCounter}`;
    vi.clearAllMocks();
    localStorage.clear();
    useChatStore.setState({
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

  it("sends the oldest queued message when the turn ends", async () => {
    await settle("done");

    expect(deliver, "engine listener registered").not.toBeNull();
    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: "continue" }),
    ));
    expect(queueOf()).toHaveLength(0);
  });

  /** The reported bug: a turn that dies with an engine error is still over, so
   *  the messages typed behind it must go out instead of parking forever. */
  it("sends the oldest queued message when the turn fails", async () => {
    await settle("error");

    expect(deliver, "engine listener registered").not.toBeNull();
    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: "continue" }),
    ));
    expect(queueOf()).toHaveLength(0);
  });

  it("keeps the queue parked when the user stopped the turn", async () => {
    await settle("error", true);

    expect(ipc.sendMessage).not.toHaveBeenCalled();
    expect(queueOf()).toHaveLength(1);
  });

  /** Jumping the queue: the chosen row goes first, and the turn in flight is
   *  stopped because an engine takes one prompt at a time. */
  it("sends the chosen row now and stops the running turn", async () => {
    useChatStore.setState((s) => ({
      bySession: {
        ...s.bySession,
        [KEY]: {
          ...s.bySession[KEY],
          queue: [
            { id: "q-1", text: "continue", images: [], queuedAt: 0 },
            { id: "q-2", text: "take another look", images: [], queuedAt: 1 },
          ],
        },
      },
    }));

    await useChatStore.getState().sendQueuedNow("q-2");

    expect(ipc.interruptSession).toHaveBeenCalled();
    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: "take another look" }),
    ));
    expect(queueOf().map((item) => item.text)).toEqual(["continue"]);
  });

  it("sends without stopping when no turn is running", async () => {
    useChatStore.setState((s) => ({
      bySession: { ...s.bySession, [KEY]: { ...s.bySession[KEY], streaming: false } },
    }));

    await useChatStore.getState().sendQueuedNow("q-1");

    expect(ipc.interruptSession).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: "continue" }),
    ));
  });

  /** A send that never becomes a turn reports no engine event, so the queue
   *  has to keep moving on its own or the rest waits forever. */
  it("keeps draining when the send itself fails", async () => {
    vi.mocked(ipc.sendMessage).mockRejectedValueOnce(new Error("spawn failed"));
    useChatStore.setState((s) => ({
      bySession: {
        ...s.bySession,
        [KEY]: {
          ...s.bySession[KEY],
          queue: [
            { id: "q-1", text: "continue", images: [], queuedAt: 0 },
            { id: "q-2", text: "take another look", images: [], queuedAt: 1 },
          ],
        },
      },
    }));

    await settle("error");

    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledTimes(2));
    expect(ipc.sendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ prompt: "take another look" }),
    );
    expect(queueOf()).toHaveLength(0);
  });
});

describe("a queue never waits for a turn that is not coming", () => {
  beforeAll(async () => {
    await useChatStore.getState().init();
  });

  beforeEach(() => {
    runId = `queue-run-${++runCounter}`;
    vi.clearAllMocks();
    localStorage.clear();
    runRouting.clear();
    useChatStore.setState({
      active: TAB,
      activeEngine: "claude",
      openTabs: [TAB],
      streamingByKey: {},
      models: { claude: "claude-sonnet-4" },
      bySession: { [KEY]: { ...EMPTY_SESSION, messages: [{ seq: 1, role: "user", text: "hi", ts: null }] } },
    });
  });

  const running = (queue: string[]) => {
    runRouting.set(runId, KEY);
    useChatStore.setState((s) => ({
      streamingByKey: { [KEY]: true },
      bySession: {
        [KEY]: {
          ...s.bySession[KEY],
          streaming: true,
          turnStartedAt: Date.now(),
          queue: queue.map((text, index) => ({ id: `q-${index + 1}`, text, images: [], queuedAt: index })),
        },
      },
    }));
  };
  const event = (kind: string, data: unknown) =>
    deliver?.([{ runId, sessionId: "s-1", engine: "claude", seq: 9, kind, data } as EngineEventPayload]);
  const sent = (prompt: string) =>
    vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ prompt })));

  /** The composer decides to queue from what is on screen: the turn may have
   *  ended in between, and no settle will come for this message. */
  it("sends at once a message queued just after the turn ended", async () => {
    useChatStore.getState().queueMessage("one more thing", [], TAB);

    await sent("one more thing");
    expect(queueOf()).toHaveLength(0);
  });

  it("keeps a message with a time waiting for its time", async () => {
    useChatStore.getState().queueMessage("later", [], TAB, Date.now() + 60_000);

    await Promise.resolve();
    expect(ipc.sendMessage).not.toHaveBeenCalled();
    expect(queueOf()).toHaveLength(1);
  });

  /** The stopped engine still talks until it is dead. Its last words must not
   *  mark the chat as running again: its `done` is ignored by then. */
  it.each(["delta", "thinking"])("sends the chosen row when the stopped turn still emits a %s", async (kind) => {
    running(["take another look"]);
    vi.mocked(ipc.interruptSession).mockImplementationOnce(async () => {
      event(kind, "last words");
      return true;
    });

    await useChatStore.getState().sendQueuedNow("q-1", KEY);

    await sent("take another look");
    expect(queueOf()).toHaveLength(0);
  });

  it("leaves a stopped chat idle, with its queue parked", async () => {
    running(["continue"]);
    vi.mocked(ipc.interruptSession).mockImplementationOnce(async () => {
      event("delta", "last words");
      return true;
    });

    await useChatStore.getState().interrupt(TAB);
    event("done", { usage: null });

    expect(useChatStore.getState().bySession[KEY]?.streaming).toBe(false);
    expect(useChatStore.getState().streamingByKey[KEY]).toBeFalsy();
    expect(ipc.sendMessage).not.toHaveBeenCalled();
    expect(queueOf()).toHaveLength(1);
  });

  /** The engine died without a word and the sweep settled its turn. */
  it("sends the queue of a turn whose engine is gone", async () => {
    running(["continue"]);
    const listener = useChatStore.getState();
    expect(listener.bySession[KEY]?.streaming).toBe(true);

    settleOrphanedRuns(useChatStore.setState, [[runId, KEY]]);

    await sent("continue");
    expect(queueOf()).toHaveLength(0);
  });

  it("sends when the chat is opened again if the turn ended while it was closed", async () => {
    running(["continue"]);
    useChatStore.setState({ openTabs: [], active: null });
    event("done", { usage: null });
    await Promise.resolve();
    expect(ipc.sendMessage).not.toHaveBeenCalled();

    useChatStore.setState({ openTabs: [TAB], active: TAB });

    await sent("continue");
    expect(queueOf()).toHaveLength(0);
  });
});

describe("queued message reorder", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useChatStore.setState({
      active: TAB,
      activeEngine: "claude",
      openTabs: [TAB],
      bySession: {
        [KEY]: {
          ...EMPTY_SESSION,
          streaming: true,
          queue: ["continue", "take another look", "one more revision"].map((text, index) => ({
            id: `q-${index + 1}`,
            text,
            images: [],
            queuedAt: index,
          })),
        },
      },
    });
  });

  /** Screen directions: the card paints newest-first, so "down" walks a row
   *  toward the head of the send order and "up" toward its tail. */
  it("moves a row one step toward the head when asked down", () => {
    useChatStore.getState().moveQueued("q-3", "down");

    expect(queueOf().map((item) => item.id)).toEqual(["q-1", "q-3", "q-2"]);
  });

  it("moves a row one step toward the tail when asked up", () => {
    useChatStore.getState().moveQueued("q-1", "up");

    expect(queueOf().map((item) => item.id)).toEqual(["q-2", "q-1", "q-3"]);
  });

  it("ignores moves past either end and unknown ids", () => {
    const { moveQueued } = useChatStore.getState();
    moveQueued("q-1", "down");
    moveQueued("q-3", "up");
    moveQueued("q-404", "up");

    expect(queueOf().map((item) => item.id)).toEqual(["q-1", "q-2", "q-3"]);
  });
});
