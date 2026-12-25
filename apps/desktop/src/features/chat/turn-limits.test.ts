import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UsageRow } from "@thock/ipc/usage";
import { useChatStore } from "@thock/chat/features/chat/store";
import { EMPTY_SESSION, type QueuedMessage } from "@thock/chat/features/chat/store/stream";
import { hasFreeSlot, nextInLine } from "@thock/chat/features/chat/store/turn-gate";
import { resetUiPrefsCache, setUiPref } from "@thock/ui/kit/ui-prefs";

const mocks = vi.hoisted(() => ({ sendMessage: vi.fn(), interruptSession: vi.fn(), usageSessionTotal: vi.fn() }));
vi.mock("@thock/ipc", async (original) => {
  const actual = await original<typeof import("@thock/ipc")>();
  return {
    ...actual,
    ipc: {
      ...actual.ipc,
      sendMessage: mocks.sendMessage,
      interruptSession: mocks.interruptSession,
      rememberSessionModel: async () => {},
      loadSessionPage: async () => ({ messages: [], nextBefore: null }),
    },
  };
});
vi.mock("@thock/ipc/usage", async (original) => ({
  ...(await original<typeof import("@thock/ipc/usage")>()),
  usageSessionTotal: mocks.usageSessionTotal,
}));

const tab = (id: string) => ({ engine: "claude", sessionId: id, workspacePath: "/w" });
const keyOf = (id: string) => `claude/${id}`;
const TABS = ["a", "b", "c", "d"].map(tab);
const queueOf = (id: string) => useChatStore.getState().bySession[keyOf(id)]?.queue ?? [];
const sent = () => mocks.sendMessage.mock.calls.map(([args]) => args.prompt);
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** The turn of a chat ends, as far as the store shows. */
function endTurn(id: string) {
  useChatStore.setState((s) => {
    const streamingByKey = { ...s.streamingByKey };
    delete streamingByKey[keyOf(id)];
    return { streamingByKey, bySession: { ...s.bySession, [keyOf(id)]: { ...s.bySession[keyOf(id)]!, streaming: false } } };
  });
}

const spent = (usd: number, billing: UsageRow["billing"]): UsageRow[] => [
  {
    key: "claude/a", billing, turns: 1, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0,
    reportedCostUsd: usd, estimatedCostUsd: 0, unpricedTurns: 0,
  },
];

beforeEach(() => {
  localStorage.clear();
  resetUiPrefsCache();
  // A send that never resolves is a turn that stays in flight.
  mocks.sendMessage.mockReset().mockReturnValue(new Promise(() => {}));
  mocks.interruptSession.mockReset().mockResolvedValue(true);
  mocks.usageSessionTotal.mockReset().mockResolvedValue([]);
  useChatStore.setState({
    openTabs: TABS,
    active: TABS[0]!,
    sessions: [],
    streamingByKey: {},
    bySession: Object.fromEntries(TABS.map((t) => [keyOf(t.sessionId), { ...EMPTY_SESSION }])),
  });
});
afterEach(() => {
  localStorage.clear();
  resetUiPrefsCache();
});

describe("agents at work together", () => {
  const { send } = useChatStore.getState();

  it("holds the message that finds every place taken, and lets the oldest go first", async () => {
    setUiPref("maxRunning", 2);
    for (const id of ["a", "b", "c", "d"]) void send(id, [], undefined, tab(id));
    await flush();
    expect(sent()).toEqual(["a", "b"]);
    expect(queueOf("c")).toMatchObject([{ text: "c", waits: "slot" }]);

    endTurn("b");
    await flush();
    expect(sent()).toEqual(["a", "b", "c"]);
    expect(queueOf("c")).toEqual([]);
    expect(queueOf("d")).toMatchObject([{ text: "d", waits: "slot" }]);
  });

  it("frees the line when the limit is lifted, and holds nobody after", async () => {
    setUiPref("maxRunning", 2);
    for (const id of ["a", "b", "c"]) void send(id, [], undefined, tab(id));
    await flush();
    expect(sent()).toEqual(["a", "b"]);
    setUiPref("maxRunning", 0);
    await flush();
    void send("d", [], undefined, tab("d"));
    await flush();
    expect(sent()).toEqual(["a", "b", "c", "d"]);
  });

  it("does not make the user wait for a message sent by hand from the queue", async () => {
    setUiPref("maxRunning", 2);
    for (const id of ["a", "b", "c"]) void send(id, [], undefined, tab(id));
    await flush();
    await useChatStore.getState().sendQueuedNow(queueOf("c")[0]!.id, keyOf("c"));
    await flush();
    expect(sent()).toEqual(["a", "b", "c"]);
  });

  it("knows a free place and who is first, whatever the order of the chats", () => {
    expect(hasFreeSlot(4, 4)).toBe(false);
    expect(hasFreeSlot(3, 4)).toBe(true);
    expect(hasFreeSlot(99, 0)).toBe(true);
    const item = (id: string, queuedAt: number, over: Partial<QueuedMessage> = {}): QueuedMessage => ({
      id, text: id, images: [], queuedAt, waits: "slot", ...over,
    });
    const chats = [
      { key: "late", queue: [item("2", 20)] },
      { key: "early", queue: [item("1", 10)] },
      { key: "parked", queue: [item("0", 0, { waits: undefined })] },
    ];
    expect(nextInLine(chats, 100)).toMatchObject({ key: "early", item: { id: "1" } });
    expect(nextInLine([...chats].reverse(), 100)).toMatchObject({ key: "early" });
    expect(nextInLine([chats[2]!], 100)).toBeNull();
  });
});

describe("spending cap of a chat", () => {
  const { send } = useChatStore.getState();

  it("stops a chat past it, says why, and keeps the message", async () => {
    setUiPref("chatSpendCap", 5);
    mocks.usageSessionTotal.mockResolvedValue(spent(5.2, "spend"));
    await send("more", [], undefined, tab("a"));
    expect(sent()).toEqual([]);
    expect(queueOf("a")).toMatchObject([{ text: "more", waits: "spend" }]);
    expect(useChatStore.getState().bySession[keyOf("a")]!.error).toContain("$5");
  });

  it("never counts a subscription", async () => {
    setUiPref("chatSpendCap", 5);
    mocks.usageSessionTotal.mockResolvedValue(spent(80, "equivalent"));
    void send("more", [], undefined, tab("a"));
    await flush();
    expect(sent()).toEqual(["more"]);
  });

  it("lets the message go when the figure cannot be read", async () => {
    setUiPref("chatSpendCap", 5);
    mocks.usageSessionTotal.mockRejectedValue(new Error("locked"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    void send("more", [], undefined, tab("a"));
    await flush();
    expect(sent()).toEqual(["more"]);
    warn.mockRestore();
  });

  it("does not ask when there is no cap", async () => {
    void send("more", [], undefined, tab("a"));
    await flush();
    expect(mocks.usageSessionTotal).not.toHaveBeenCalled();
    expect(sent()).toEqual(["more"]);
  });
});

describe("a message sent while the agent works", () => {
  const working = () =>
    useChatStore.setState((s) => ({
      streamingByKey: { [keyOf("a")]: true },
      bySession: { ...s.bySession, [keyOf("a")]: { ...EMPTY_SESSION, streaming: true } },
    }));

  it("waits its turn by default", async () => {
    working();
    useChatStore.getState().queueMessage("next", [], tab("a"));
    await flush();
    expect(sent()).toEqual([]);
    expect(queueOf("a")).toMatchObject([{ text: "next" }]);
  });

  it("stops the reply and goes when the user prefers to interrupt", async () => {
    setUiPref("whileRunning", "interrupt");
    working();
    useChatStore.getState().queueMessage("next", [], tab("a"));
    await vi.waitFor(() => expect(sent()).toEqual(["next"]));
    expect(queueOf("a")).toEqual([]);
  });
});
