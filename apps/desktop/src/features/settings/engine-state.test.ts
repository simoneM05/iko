// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { LimitRow } from "@thock/chat/features/chat/usage-limits";
import type { UsageRow } from "@thock/ipc/usage";
import { monthByEngine, paceKey, payOf, runsOut } from "@thock/settings/features/settings/engine-state";

const NOW = Date.UTC(2026, 0, 10, 12);
const HOUR = 3_600_000;

const limit = (id: string, percent: number | null, hoursLeft: number | null, expired = false) =>
  ({ window: { id, usedPercent: percent, resetsAt: hoursLeft === null ? null : (NOW + hoursLeft * HOUR) / 1000 }, percent, expired }) as unknown as LimitRow;

const usage = (key: string, billing: string, turns: number, costUsd: number) =>
  ({ key, billing, turns, reportedCostUsd: costUsd, estimatedCostUsd: 0, unpricedTurns: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }) as unknown as UsageRow;

describe("how an engine is paid", () => {
  it("goes by its limits first, then by most of the month's turns", () => {
    const month = monthByEngine([usage("kimi", "spend", 9, 4), usage("kimi", "equivalent", 2, 1), usage("claude", "equivalent", 3, 7)]);
    expect(payOf([], month.kimi)).toBe("api");
    expect(payOf([], month.claude)).toBe("subscription");
    expect(payOf([limit("five_hour", 3, 2)], month.kimi)).toBe("subscription");
  });

  it("says nothing when nothing is known, nor for a local model", () => {
    expect(payOf([], undefined)).toBeNull();
    expect(payOf([], monthByEngine([usage("pi", "local", 5, 0)]).pi)).toBeNull();
  });
});

describe("the pace of a limit", () => {
  it("compares the share used with the share of time gone", () => {
    // Half of the five hours are gone.
    expect(runsOut(limit("five_hour", 60, 2.5), NOW)).toBe(true);
    expect(runsOut(limit("five_hour", 40, 2.5), NOW)).toBe(false);
  });

  it("does not guess: too early, unknown window, no figures, past the reset", () => {
    expect(runsOut(limit("five_hour", 5, 4.9), NOW)).toBeNull();
    expect(runsOut(limit("strange", 60, 2), NOW)).toBeNull();
    expect(runsOut(limit("five_hour", null, 2), NOW)).toBeNull();
    expect(runsOut(limit("five_hour", 60, null), NOW)).toBeNull();
    expect(runsOut(limit("five_hour", 60, 2, true), NOW)).toBeNull();
    expect(paceKey([], NOW)).toBeNull();
  });

  it("names the limit that ends first, and one that is over before all", () => {
    const week = limit("seven_day", 90, 84);
    expect(paceKey([limit("five_hour", 60, 2.5), week], NOW)).toBe("fiveHours");
    expect(paceKey([limit("five_hour", 10, 2.5), week], NOW)).toBe("week");
    expect(paceKey([limit("five_hour", 10, 2.5)], NOW)).toBe("fine");
    expect(paceKey([limit("five_hour", 60, 2.5), limit("seven_day", 100, 84)], NOW)).toBe("outWeek");
    // One model's own week is not the plan.
    expect(paceKey([limit("five_hour", 10, 2.5), limit("seven_day_opus", 95, 84)], NOW)).toBe("fine");
  });
});
