// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { RateLimitsPayload } from "@thock/ipc/usage";
import { closingQuestion, inQuietHours, limitsToAnnounce, type AnnouncedLimits } from "@thock/chat/features/chat/notice-rules";

it("finds the question a reply ends with, and only that", () => {
  expect(closingQuestion("Done.\n\nAll green. Shall I publish it?")).toBe("Shall I publish it?");
  expect(closingQuestion("- **Vuoi la versione 0.7.11?**")).toBe("Vuoi la versione 0.7.11?");
  expect(closingQuestion("Why did it fail? A missing file.")).toBeNull();
  expect(closingQuestion("")).toBeNull();
});

const NOW = 1_800_000_000_000;
const RESET = NOW / 1000 + 3600;
const report = (usedPercent: number | null, over: { id?: string; resetsAt?: number | null } = {}): RateLimitsPayload => ({
  engine: "claude",
  receivedAt: NOW,
  windows: [{ id: over.id ?? "five_hour", usedPercent, resetsAt: over.resetsAt === undefined ? RESET : over.resetsAt }],
});
const steps = (payload: RateLimitsPayload, announced: AnnouncedLimits = {}) =>
  limitsToAnnounce(payload, announced, NOW).map(({ step }) => step);

describe("quiet hours", () => {
  const at = (hour: number) => new Date(2026, 0, 1, hour, 30);

  it("run across midnight, the end excluded", () => {
    expect([21, 22, 23, 0, 7, 8, 12].map((hour) => inQuietHours("22-8", at(hour)))).toEqual([
      false, true, true, true, true, false, false,
    ]);
    expect(inQuietHours("20-9", at(8))).toBe(true);
    expect(inQuietHours("off", at(3))).toBe(false);
  });
});

describe("plan limits to announce", () => {
  it("speaks at 80 and at 95, once each until the window resets", () => {
    expect(steps(report(79.9))).toEqual([]);
    expect(steps(report(80))).toEqual([80]);
    expect(steps(report(97))).toEqual([95]);
    const at80: AnnouncedLimits = { "claude/five_hour": { resetsAt: RESET, step: 80 } };
    expect(steps(report(90), at80)).toEqual([]);
    expect(steps(report(95), at80)).toEqual([95]);
    // The same window, reported a few seconds apart.
    expect(steps(report(90, { resetsAt: RESET + 30 }), at80)).toEqual([]);
    // The next window starts over.
    expect(steps(report(85, { resetsAt: RESET + 5 * 3600 }), at80)).toEqual([80]);
  });

  it("stays quiet on an unknown figure, a window already over and the extra credit", () => {
    expect(steps(report(null))).toEqual([]);
    expect(steps(report(99, { resetsAt: NOW / 1000 - 1 }))).toEqual([]);
    expect(steps(report(99, { id: "overage" }))).toEqual([]);
    expect(steps(report(99, { resetsAt: null }))).toEqual([95]);
  });
});
