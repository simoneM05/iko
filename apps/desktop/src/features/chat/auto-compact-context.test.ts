import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AUTO_COMPACT_STORAGE_KEY,
  compactAtOf,
  compactsItself,
  DEFAULT_AUTO_COMPACT_THRESHOLD,
  getAutoCompactSettings,
  hasPendingUserInput,
  migrateAutoCompactSettings,
  normalizeAutoCompactThreshold,
  setAutoCompactEnabled,
  setAutoCompactThreshold,
  shouldAutoCompact,
} from "@thock/chat/features/chat/auto-compact-context";
import { setUiPref } from "@thock/ui/kit/ui-prefs";

const SESSION_A = "omp/session-a/workspace-a";
const SESSION_B = "claude/session-b/workspace-b";

describe("auto compact context settings", () => {
  beforeEach(() => {
    localStorage.clear();
    setAutoCompactEnabled(SESSION_A, false);
    setAutoCompactThreshold(SESSION_A, DEFAULT_AUTO_COMPACT_THRESHOLD);
  });

  it.each([
    [0, 1],
    [101, 100],
    ["42", 42],
    ["", DEFAULT_AUTO_COMPACT_THRESHOLD],
    ["not-a-number", DEFAULT_AUTO_COMPACT_THRESHOLD],
  ])("normalizes %s to %s", (value, expected) => {
    expect(normalizeAutoCompactThreshold(value)).toBe(expected);
  });

  it("persists settings per session without leaking between sessions", () => {
    setAutoCompactEnabled(SESSION_A, true);
    setAutoCompactThreshold(SESSION_A, 72);

    expect(getAutoCompactSettings(SESSION_A)).toEqual({ enabled: true, threshold: 72 });
    expect(getAutoCompactSettings(SESSION_B)).toEqual({
      enabled: false,
      threshold: DEFAULT_AUTO_COMPACT_THRESHOLD,
    });
    expect(JSON.parse(localStorage.getItem(AUTO_COMPACT_STORAGE_KEY) ?? "{}")[SESSION_A]).toEqual({
      enabled: true,
      threshold: 72,
    });
  });
  it("does not persist an empty session key", () => {
    localStorage.clear();
    setAutoCompactEnabled("", true);
    setAutoCompactThreshold("", 55);
    expect(localStorage.getItem(AUTO_COMPACT_STORAGE_KEY)).toBeNull();
  });

  it("carries a pending tab's settings onto the native session it adopts", () => {
    localStorage.clear();
    const pending = "new:omp:S:/ws";
    const native = "omp/sess-1";
    setAutoCompactThreshold(pending, 5);
    setAutoCompactEnabled(pending, true);

    migrateAutoCompactSettings(pending, native);

    expect(getAutoCompactSettings(native)).toEqual({ enabled: true, threshold: 5 });
    const stored = JSON.parse(localStorage.getItem(AUTO_COMPACT_STORAGE_KEY) ?? "{}");
    expect(stored[pending]).toBeUndefined();
  });

  it("keeps settings the native session already has", () => {
    localStorage.clear();
    const pending = "new:omp:S:/ws";
    const native = "omp/sess-2";
    setAutoCompactThreshold(pending, 5);
    setAutoCompactEnabled(native, true);
    setAutoCompactThreshold(native, 60);

    migrateAutoCompactSettings(pending, native);

    expect(getAutoCompactSettings(native)).toEqual({ enabled: true, threshold: 60 });
    expect(
      JSON.parse(localStorage.getItem(AUTO_COMPACT_STORAGE_KEY) ?? "{}")[pending],
    ).toBeUndefined();
  });

  it("is a no-op without pending settings or with equal keys", () => {
    localStorage.clear();
    migrateAutoCompactSettings("new:omp:S:/ws", "omp/sess-3");
    expect(localStorage.getItem(AUTO_COMPACT_STORAGE_KEY)).toBeNull();
    setAutoCompactEnabled("omp/sess-3", true);
    migrateAutoCompactSettings("omp/sess-3", "omp/sess-3");
    expect(getAutoCompactSettings("omp/sess-3")).toEqual({ enabled: true, threshold: 80 });
  });
});

describe("shouldAutoCompact", () => {
  const base = {
    enabled: true,
    threshold: 80,
    usagePct: 80,
    streaming: false,
    compacting: false,
    attemptedAtPct: null as number | null,
  };

  it("triggers at the threshold", () => {
    expect(shouldAutoCompact(base)).toBe(true);
  });

  it("does not trigger below the threshold, while streaming, while compacting, or when disabled", () => {
    expect(shouldAutoCompact({ ...base, usagePct: 79 })).toBe(false);
    expect(shouldAutoCompact({ ...base, streaming: true })).toBe(false);
    expect(shouldAutoCompact({ ...base, compacting: true })).toBe(false);
    expect(shouldAutoCompact({ ...base, enabled: false })).toBe(false);
    expect(shouldAutoCompact({ ...base, usagePct: undefined })).toBe(false);
  });

  it("holds the level it already tried and retries once the context grows past it", () => {
    expect(shouldAutoCompact({ ...base, attemptedAtPct: 80 })).toBe(false);
    expect(shouldAutoCompact({ ...base, attemptedAtPct: 79 })).toBe(true);
    expect(shouldAutoCompact({ ...base, usagePct: 82, attemptedAtPct: 80 })).toBe(true);
  });
});

describe("hasPendingUserInput", () => {
  it("flags a live question, grant or plan dock and ignores settled rows", () => {
    expect(hasPendingUserInput([])).toBe(false);
    expect(hasPendingUserInput([{ question: { status: "answered" } }])).toBe(false);
    expect(hasPendingUserInput([{ question: { status: "pending" } }])).toBe(true);
    expect(hasPendingUserInput([{ grant: { status: "pending" } }])).toBe(true);
    expect(hasPendingUserInput([{ grant: { status: "granted" } }])).toBe(false);
    expect(hasPendingUserInput([{ planReview: { status: "awaiting_review" } }])).toBe(true);
    expect(hasPendingUserInput([{ planReview: { status: "submitting" } }])).toBe(true);
    expect(hasPendingUserInput([{ planReview: { status: "approved" } }])).toBe(false);
  });
});

describe("who sums the chat up", () => {
  const KEY = "claude/sums-up";
  afterEach(() => setUiPref("autoCompact", false));

  it("Claude Code does it by itself, the others are asked", () => {
    expect(compactsItself("claude")).toBe(true);
    expect(compactsItself("omp")).toBe(false);
    expect(compactsItself(undefined)).toBe(false);
  });

  it("tells it the percentage of the chat, and nothing when that is off", () => {
    expect(compactAtOf(KEY)).toEqual({});
    setUiPref("autoCompact", true);
    setUiPref("autoCompactAt", 60);
    expect(compactAtOf(KEY)).toEqual({ compactAt: 60 });
    expect(getAutoCompactSettings(KEY)).toBe(getAutoCompactSettings(KEY));
    setAutoCompactThreshold(KEY, 45);
    expect(compactAtOf(KEY)).toEqual({ compactAt: 45 });
    setAutoCompactEnabled(KEY, false);
    expect(compactAtOf(KEY)).toEqual({});
    setUiPref("autoCompactAt", 80);
  });
});
