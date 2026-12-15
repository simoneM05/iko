import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import type { RateLimitsPayload } from "@thock/ipc/usage";
import {
  applyRateLimitsEvent,
  formatResetTime,
  formatUsd,
  limitsMeterVisible,
  mergeRateLimits,
  meterWindows,
  recordTurnCost,
  rowCost,
  sessionCostKey,
  useUsageLimitsStore,
  windowLabel,
} from "@thock/chat/features/chat/usage-limits";
import { useChatStore } from "@thock/chat/features/chat/store";
import { handleEngineEvents, type EngineEventDeps } from "@thock/chat/features/chat/store/engine-events";
import { sessionKey } from "@thock/chat/features/chat/store/persistence";
import { EMPTY_SESSION, runRouting } from "@thock/chat/features/chat/store/stream";

vi.mock("@thock/ipc", () => ({
  ipc: { rescanSessions: vi.fn(async () => {}) },
}));
vi.mock("@thock/ipc/events", () => ({
  listenEngineEvents: vi.fn(async () => () => {}),
  listenSessionsChanged: vi.fn(async () => () => {}),
}));

const NOW = new Date(2026, 11, 15, 9, 0).getTime(); // Tuesday 15 Dec 2026, 09:00 local
const sec = (ms: number) => Math.floor(ms / 1000);

function payload(windows: RateLimitsPayload["windows"], receivedAt = NOW): RateLimitsPayload {
  return { engine: "claude", windows, receivedAt };
}

beforeEach(() => {
  useUsageLimitsStore.setState({ byEngine: {}, sessionCosts: {} });
});

describe("rate-limits store", () => {
  it("merges windows by id: one window per Claude event keeps the others", () => {
    const first = payload([{ id: "five_hour", usedPercent: 20, resetsAt: 100 }]);
    const second = payload([{ id: "seven_day", usedPercent: 50, resetsAt: 200 }], NOW + 1);
    const third = payload([{ id: "five_hour", usedPercent: 35, resetsAt: 100, status: "allowed" }], NOW + 2);
    const merged = mergeRateLimits(mergeRateLimits(mergeRateLimits(undefined, first), second), third);
    expect(merged.windows).toHaveLength(2);
    expect(merged.windows.find((w) => w.id === "five_hour")).toMatchObject({ usedPercent: 35, status: "allowed" });
    expect(merged.windows.find((w) => w.id === "seven_day")?.usedPercent).toBe(50);
    expect(merged.receivedAt).toBe(NOW + 2);
  });

  it("keeps one snapshot per engine and drops malformed payloads", () => {
    applyRateLimitsEvent(payload([{ id: "five_hour", usedPercent: 10, resetsAt: null }]), "claude");
    applyRateLimitsEvent(
      { engine: "codex", windows: [{ id: "seven_day", usedPercent: 3, resetsAt: null }], receivedAt: NOW },
      "codex",
    );
    applyRateLimitsEvent({ windows: "nope" }, "claude");
    applyRateLimitsEvent({ windows: [{ usedPercent: 1 }] }, "claude");
    const { byEngine } = useUsageLimitsStore.getState();
    expect(Object.keys(byEngine).sort()).toEqual(["claude", "codex"]);
    expect(byEngine.claude?.windows).toEqual([{ id: "five_hour", usedPercent: 10, resetsAt: null }]);
  });

  it("is fed by the rate_limits engine event, which needs no run or session", () => {
    const deps: EngineEventDeps = {
      set: useChatStore.setState,
      get: useChatStore.getState,
      drainQueue: () => {},
      markUnseenIfBackground: () => {},
      upsertSessionMeta: () => {},
    };
    handleEngineEvents(
      [
        {
          runId: "unrouted-run",
          sessionId: null,
          engine: "claude",
          seq: 1,
          kind: "rate_limits",
          data: payload([{ id: "seven_day", usedPercent: 64, resetsAt: null, status: "allowed" }]),
        },
      ],
      deps,
    );
    expect(useUsageLimitsStore.getState().byEngine.claude?.windows[0]?.usedPercent).toBe(64);
  });

  it("sums the done events' cost per conversation, flags estimates, skips unpriced turns", () => {
    const KEY = sessionKey("codex", "s-9", "/tmp/ws");
    const runId = "cost-run-1";
    runRouting.set(runId, KEY);
    useChatStore.setState({
      bySession: { [KEY]: { ...EMPTY_SESSION, streaming: true } },
      streamingByKey: {},
    });
    const deps: EngineEventDeps = {
      set: useChatStore.setState,
      get: useChatStore.getState,
      drainQueue: () => {},
      markUnseenIfBackground: () => {},
      upsertSessionMeta: () => {},
    };
    handleEngineEvents(
      [
        {
          runId,
          sessionId: "s-9",
          engine: "codex",
          seq: 5,
          kind: "done",
          data: { usage: { input_tokens: 10, output_tokens: 2, cost_usd: 0.25, cost_estimated: true } },
        },
      ],
      deps,
    );
    recordTurnCost("codex", "s-9", { cost_usd: 0.5, cost_estimated: false });
    recordTurnCost("codex", "s-9", { cost_usd: null });
    recordTurnCost("codex", "s-9", { input_tokens: 4 });
    expect(useUsageLimitsStore.getState().sessionCosts[sessionCostKey("codex", "s-9")]).toEqual({
      usd: 0.75,
      estimated: true,
      turns: 2,
    });
  });
});

describe("limits meter visibility", () => {
  const later = sec(NOW) + 3600;
  const windows = (five: number, status?: string) =>
    meterWindows(
      payload([
        { id: "five_hour", usedPercent: five, resetsAt: later, ...(status ? { status } : {}) },
        { id: "seven_day", usedPercent: 10, resetsAt: later },
        { id: "seven_day_opus", usedPercent: 99, resetsAt: later },
      ]),
    );

  it("meters only the 5-hour and weekly windows, in that order", () => {
    expect(windows(1).map((w) => w.id)).toEqual(["five_hour", "seven_day"]);
  });

  it("shows nothing without data", () => {
    expect(limitsMeterVisible([], "full", NOW)).toBe(false);
    expect(limitsMeterVisible([], "essential", NOW)).toBe(false);
  });

  it("full: always once data exists; hidden: never", () => {
    expect(limitsMeterVisible(windows(1), "full", NOW)).toBe(true);
    expect(limitsMeterVisible(windows(99), "hidden", NOW)).toBe(false);
  });

  it("essential: from 70%, or on a warning/rejected status", () => {
    expect(limitsMeterVisible(windows(69), "essential", NOW)).toBe(false);
    expect(limitsMeterVisible(windows(70), "essential", NOW)).toBe(true);
    expect(limitsMeterVisible(windows(5, "allowed_warning"), "essential", NOW)).toBe(true);
    expect(limitsMeterVisible(windows(5, "rejected"), "essential", NOW)).toBe(true);
    expect(limitsMeterVisible(windows(5, "allowed"), "essential", NOW)).toBe(false);
  });

  it("essential: a window past its reset time no longer counts", () => {
    const expired = meterWindows(payload([{ id: "five_hour", usedPercent: 95, resetsAt: sec(NOW) - 60, status: "rejected" }]));
    expect(limitsMeterVisible(expired, "essential", NOW)).toBe(false);
  });
});

describe("formatting", () => {
  const it_ = i18n.getFixedT("it");
  const en = i18n.getFixedT("en");

  it("reset time: today as a time, later in the week as a weekday", () => {
    const today = sec(new Date(2026, 11, 15, 14, 30).getTime());
    expect(formatResetTime(today, NOW, "it", it_)).toBe("si azzera alle 14:30");
    const monday = sec(new Date(2026, 11, 21, 10, 0).getTime());
    expect(formatResetTime(monday, NOW, "it", it_)).toBe("si azzera lunedì 10:00");
    expect(formatResetTime(monday, NOW, "en", en)).toMatch(/^resets Monday 10:00/);
  });

  it("reset time: unknown is empty, past says it has reset, far out shows a date", () => {
    expect(formatResetTime(null, NOW, "it", it_)).toBe("");
    expect(formatResetTime(sec(NOW) - 1, NOW, "it", it_)).toBe("azzerata");
    const far = sec(new Date(2027, 0, 10, 8, 0).getTime());
    expect(formatResetTime(far, NOW, "it", it_)).toBe("si azzera 10 gen 08:00");
  });

  it("dollars: ~ only in front of our estimates", () => {
    expect(formatUsd(1.5, false, "en")).toBe("$1.50");
    expect(formatUsd(1.5, true, "en")).toBe("~$1.50");
    expect(formatUsd(0.004, true, "en")).toBe("~< $0.01");
    expect(formatUsd(0, false, "en")).toBe("$0.00");
    expect(formatUsd(2.25, true, "it")).toMatch(/^~2,25\s\$$/);
  });

  it("a summary row is estimated as soon as part of it is", () => {
    const row = {
      key: "claude",
      turns: 3,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reportedCostUsd: 1,
      estimatedCostUsd: 0.5,
      unpricedTurns: 0,
    };
    expect(rowCost(row)).toEqual({ usd: 1.5, estimated: true });
    expect(rowCost({ ...row, estimatedCostUsd: 0 })).toEqual({ usd: 1, estimated: false });
  });

  it("window labels", () => {
    expect(windowLabel("five_hour", it_)).toBe("Finestra di 5 ore");
    expect(windowLabel("seven_day", it_)).toBe("Settimana");
    expect(windowLabel("seven_day_opus", it_)).toBe("Settimana · Opus");
    expect(windowLabel("codex:primary:60", it_)).toBe("Finestra di un'ora");
    expect(windowLabel("codex:secondary:2880", en)).toBe("2-day window");
  });
});
