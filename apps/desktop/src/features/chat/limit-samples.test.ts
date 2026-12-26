import { beforeEach, describe, expect, it } from "vitest";
import type { RateLimitWindow } from "@thock/ipc/usage";
import {
  addReading,
  LIMIT_SAMPLES_KEY,
  MAX_SAMPLES,
  readLimitHistory,
  recordLimitReading,
  type LimitHistory,
} from "@thock/chat/features/chat/limit-samples";
import { applyRateLimitsEvent } from "@thock/chat/features/chat/usage-limits";

const NOW = 1_797_000_000_000;
const MIN = 60_000;
const RESET = NOW / 1000 + 3600;

const add = (history: LimitHistory, at: number, percent: number | null, resetsAt: number | null = RESET, now = at, id = "five_hour") =>
  addReading(history, { engine: "claude", receivedAt: at, windows: [{ id, usedPercent: percent, resetsAt } as RateLimitWindow] }, now);
const samples = (history: LimitHistory) => history["claude/five_hour"]?.samples;

beforeEach(() => localStorage.clear());

describe("limit samples", () => {
  it("keeps the readings of one window in time order, also when they arrive late", () => {
    let h = add({}, NOW, 10);
    h = add(h, NOW + 2 * MIN, 30);
    h = add(h, NOW + MIN, 20, RESET, NOW + 2 * MIN);
    expect(samples(h)).toEqual([[NOW, 10], [NOW + MIN, 20], [NOW + 2 * MIN, 30]]);
  });

  it("the same reading twice (two windows of the app) counts once", () => {
    const once = add({}, NOW, 10);
    expect(add(once, NOW, 10)).toEqual(once);
  });

  it("a new window starts over; a late reading of the old one is dropped", () => {
    const next = RESET + 5 * 3600;
    let h = add(add({}, NOW, 80), NOW + 10 * MIN, 5, next);
    expect(h["claude/five_hour"]).toMatchObject({ resetsAt: next, samples: [[NOW + 10 * MIN, 5]] });
    h = add(h, NOW + MIN, 82, RESET, NOW + 10 * MIN);
    expect(samples(h)).toEqual([[NOW + 10 * MIN, 5]]);
  });

  it("another account (an earlier reset, read later) replaces what was there", () => {
    const h = add(add({}, NOW, 80), NOW + MIN, 12, RESET - 1800);
    expect(h["claude/five_hour"]).toMatchObject({ resetsAt: RESET - 1800, samples: [[NOW + MIN, 12]] });
  });

  it("a reset time that wobbles by seconds is the same window", () => {
    const h = add(add({}, NOW, 10), NOW + MIN, 20, RESET + 40);
    expect(h["claude/five_hour"]).toMatchObject({ resetsAt: RESET + 40, samples: [[NOW, 10], [NOW + MIN, 20]] });
  });

  it("the clock moved back: what it wrote ahead goes, new readings count", () => {
    let h = add({}, NOW, 10);
    h = add(h, NOW + 600 * MIN, 50);
    h = add(h, NOW + MIN, 20);
    expect(samples(h)).toEqual([[NOW, 10], [NOW + MIN, 20]]);
    // A stamp ahead of this clock is taken as now.
    expect(samples(add({}, NOW + 600 * MIN, 30, RESET, NOW))).toEqual([[NOW, 30]]);
  });

  it("without a reset time only the last figure stays; without a figure nothing changes", () => {
    const h = add(add({}, NOW, 10, null), NOW + MIN, 20, null);
    expect(h["claude/five_hour"]).toMatchObject({ resetsAt: null, samples: [[NOW + MIN, 20]] });
    expect(add(h, NOW + 2 * MIN, null)).toEqual(h);
  });

  it("stays bounded, keeps the first and the last, and forgets old limits", () => {
    let h: LimitHistory = {};
    for (let i = 0; i < 400; i++) h = add(h, NOW + i * 1000, i / 4);
    expect(samples(h)).toHaveLength(MAX_SAMPLES);
    expect(samples(h)![0]).toEqual([NOW, 0]);
    expect(samples(h)![MAX_SAMPLES - 1]).toEqual([NOW + 399_000, 99.75]);
    for (let i = 0; i < 40; i++) h = add(h, NOW + 400_000 + i, 1, RESET, NOW + 400_000 + i, `codex:x${i}:60`);
    expect(Object.keys(h)).toHaveLength(24);
    const later = NOW + 40 * 86_400_000;
    expect(Object.keys(add(h, later, 1, later / 1000 + 60, later, "seven_day"))).toEqual(["claude/seven_day"]);
  });

  it("is written by the rate_limits event and read back; a broken store is empty", () => {
    recordLimitReading({ engine: "codex", receivedAt: NOW, windows: [{ id: "seven_day", usedPercent: 140, resetsAt: RESET }] }, NOW);
    expect(readLimitHistory()["codex/seven_day"]?.samples).toEqual([[NOW, 100]]);
    applyRateLimitsEvent({ windows: [{ id: "five_hour", usedPercent: 7, resetsAt: null }], receivedAt: 1000 }, "claude");
    expect(readLimitHistory()["claude/five_hour"]).toBeUndefined(); // decades old: pruned
    applyRateLimitsEvent({ windows: [{ id: "five_hour", usedPercent: 7, resetsAt: null }] }, "claude");
    expect(readLimitHistory()["claude/five_hour"]?.samples[0]?.[1]).toBe(7);
    localStorage.setItem(LIMIT_SAMPLES_KEY, '{"a":{"engine":"claude","id":"x","resetsAt":null,"samples":[["1",2],[3]]},"b":7}');
    expect(readLimitHistory()).toEqual({});
    localStorage.setItem(LIMIT_SAMPLES_KEY, "{");
    expect(readLimitHistory()).toEqual({});
  });
});
