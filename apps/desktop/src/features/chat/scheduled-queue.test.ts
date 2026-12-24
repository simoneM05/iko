import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "@thock/chat/features/chat/store";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";
import { MAX_QUEUE_WAIT_MS, nextQueueCheck, nextToSend } from "@thock/chat/features/chat/store/scheduled-queue";
import { limitBackAt } from "@thock/chat/features/chat/usage-limit-rules";

const mocks = vi.hoisted(() => ({ sendMessage: vi.fn() }));
vi.mock("@thock/ipc", async (original) => {
  const actual = await original<typeof import("@thock/ipc")>();
  return { ...actual, ipc: { ...actual.ipc, sendMessage: mocks.sendMessage, rememberSessionModel: async () => {} } };
});

const TAB = { engine: "claude", sessionId: "s-1", workspacePath: "/w" };
const KEY = "claude/s-1";
const NOW = 1_800_000_000_000;
const row = (id: string, sendAt?: number) => ({ id, text: id, images: [], queuedAt: 0, sendAt });
const sent = () => mocks.sendMessage.mock.calls.map(([args]) => args.prompt);

describe("messages that wait for the limit", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    mocks.sendMessage.mockReset().mockReturnValue(new Promise(() => {}));
    useChatStore.setState({
      openTabs: [TAB], active: TAB, sessions: [], streamingByKey: {},
      bySession: { [KEY]: { ...EMPTY_SESSION } },
    });
  });
  afterEach(() => vi.useRealTimers());

  it("leaves by itself at its time, once", async () => {
    useChatStore.getState().queueMessage("later", [], TAB, NOW + 3 * 3_600_000);
    await vi.advanceTimersByTimeAsync(3 * 3_600_000 - 1);
    expect(sent()).toEqual([]);
    await vi.advanceTimersByTimeAsync(2);
    expect(sent()).toEqual(["later"]);
    expect(useChatStore.getState().bySession[KEY].queue).toEqual([]);
    await vi.advanceTimersByTimeAsync(24 * 3_600_000);
    expect(sent()).toHaveLength(1);
  });

  it("does not leave once removed, and leaves at once when asked", async () => {
    const { queueMessage, removeQueued, sendQueuedNow } = useChatStore.getState();
    queueMessage("dropped", [], TAB, NOW + 1000);
    removeQueued(useChatStore.getState().bySession[KEY].queue[0].id, KEY);
    queueMessage("hurried", [], TAB, NOW + 3_600_000);
    await sendQueuedNow(useChatStore.getState().bySession[KEY].queue[0].id, KEY);
    await vi.advanceTimersByTimeAsync(3 * 3_600_000);
    expect(sent()).toEqual(["hurried"]);
  });

  it("does not hold back the messages behind it", () => {
    expect(nextToSend([row("a", NOW + 1), row("b")], NOW)?.id).toBe("b");
    expect(nextToSend([row("a", NOW), row("b")], NOW)?.id).toBe("a");
    expect(nextToSend([row("a", NOW + 1)], NOW)).toBeUndefined();
    expect(nextQueueCheck([[row("b")]], NOW)).toBeNull();
    expect(nextQueueCheck([[row("a", NOW + 5000)], [row("b", NOW + 9000)]], NOW)).toBe(5000);
    // Due, but its chat was busy: no tight loop.
    expect(nextQueueCheck([[row("a", NOW - 1)]], NOW)).toBe(MAX_QUEUE_WAIT_MS);
  });
});

describe("when the limit is back", () => {
  const window = (id: string, usedPercent: number, status: string | null, hours: number | null) => ({
    id, usedPercent, status, resetsAt: hours === null ? null : NOW / 1000 + hours * 3600,
  });
  const back = (...windows: ReturnType<typeof window>[]) =>
    limitBackAt({ windows } as never, "claude-opus", NOW);
  const at = (hours: number) => NOW + hours * 3_600_000 + 30_000;

  it("is the last reset among the windows used up", () => {
    expect(back(window("five_hour", 100, "rejected", 2), window("seven_day", 60, "allowed", 50))).toBe(at(2));
    expect(back(window("five_hour", 100, "rejected", 2), window("seven_day", 100, "rejected", 50))).toBe(at(50));
    expect(back(window("five_hour", 40, "allowed", 2), window("seven_day_sonnet", 100, "rejected", 50))).toBeNull();
  });

  it("is unknown with room left, no reset time, a past reset or paid extra usage", () => {
    expect(back(window("five_hour", 90, "allowed_warning", 2))).toBeNull();
    expect(back(window("five_hour", 100, "rejected", null))).toBeNull();
    expect(back(window("five_hour", 100, "rejected", -1))).toBeNull();
    expect(back(window("five_hour", 100, "rejected", 2), window("overage", 5, "allowed", 90))).toBeNull();
    expect(back(window("five_hour", 100, "rejected", 2), window("overage", 0, "rejected", 90))).toBe(at(2));
  });
});
