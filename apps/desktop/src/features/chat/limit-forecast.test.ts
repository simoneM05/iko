// @vitest-environment node
import { describe, expect, it } from "vitest";
import { forecast, valueAt, type ForecastInput } from "@thock/chat/features/chat/limit-forecast";

const at = (input: Partial<ForecastInput>) => forecast({ used: 50, limit: 100, startMs: 0, endMs: 1000, nowMs: 500, ...input });

describe("forecast", () => {
  it("goes on at the average pace: enough, or a stop before the end", () => {
    expect(at({ used: 40 })).toMatchObject({ now: 50, end: 80, hit: null, full: false });
    const short = at({ used: 80 })!;
    expect(short.end).toBe(160);
    expect(short.hit).toBeCloseTo(62.5);
    // A stop right before the reset is not a stop.
    expect(at({ used: 50.5 })!.hit).toBeNull();
  });

  it("nothing used: a flat line, nothing to announce", () => {
    expect(at({ used: 0 })).toMatchObject({ points: [[0, 0], [50, 0]], end: 0, hit: null, full: false });
  });

  it("at the limit or past it there is no pace, only since when", () => {
    expect(at({ used: 120 })).toMatchObject({ end: null, full: true });
    expect(at({ used: 100, samples: [[100, 50], [200, 100], [400, 100]] })).toMatchObject({ hit: 20, full: true });
    expect(at({ used: 60, blocked: true })).toMatchObject({ hit: 50, full: true });
  });

  it("just reset: too early for a forecast", () => {
    expect(at({ used: 3, nowMs: 20 })).toMatchObject({ end: null, hit: null, full: false });
    expect(at({ used: 0, nowMs: 0 })).toMatchObject({ points: [[0, 0]], end: null });
  });

  it("no window, no curve: over, before its start, unknown ends", () => {
    expect(at({ nowMs: 1000 })).toBeNull();
    expect(at({ nowMs: 90_000 })).toBeNull();
    expect(at({ nowMs: -5 })).toBeNull();
    expect(at({ endMs: 0 })).toBeNull();
    expect(at({ startMs: NaN })).toBeNull();
    expect(at({ used: NaN })).toBeNull();
  });

  it("few readings: the straight average; enough: the real line, flat to now", () => {
    expect(at({ samples: [[100, 10], [300, 50]] })!.points).toEqual([[0, 0], [50, 50]]);
    expect(at({ samples: [[300, 50], [100, 10], [200, 12]] })!.points).toEqual([[0, 0], [10, 10], [20, 12], [30, 50], [50, 50]]);
  });

  it("readings outside the window or from the future are left out", () => {
    const { points } = at({ samples: [[-50, 90], [100, 10], [200, 20], [300, 30], [700, 99]] })!;
    expect(points.map(([x]) => x)).toEqual([0, 10, 20, 30, 50]);
  });

  it("without a limit it only grows", () => {
    expect(at({ used: 500, limit: null })).toMatchObject({ end: 1000, hit: null, full: false });
  });

  it("points never go back in time and the forecast starts from now", () => {
    for (let seed = 1; seed < 200; seed++) {
      const rnd = (n: number) => ((seed * 7919 + n * 104_729) % 1000) / 1000;
      const nowMs = 1 + Math.floor(rnd(1) * 998);
      const used = rnd(2) * 130;
      const samples = Array.from({ length: seed % 9 }, (_, i) => [Math.floor(rnd(i + 3) * 1200) - 100, rnd(i + 20) * 100] as const);
      const curve = at({ used, nowMs, samples })!;
      curve.points.forEach(([x], i) => i > 0 && expect(x).toBeGreaterThanOrEqual(curve.points[i - 1]![0]));
      expect(curve.points[curve.points.length - 1]).toEqual([curve.now, used]);
      if (curve.hit !== null && !curve.full) {
        expect(curve.hit).toBeGreaterThan(curve.now);
        expect(valueAt(curve, curve.hit)).toBeCloseTo(100);
      }
    }
  });
});

describe("valueAt", () => {
  it("reads the line before now and the pace after it", () => {
    const curve = at({ samples: [[100, 10], [300, 30], [400, 50]] })!;
    expect(valueAt(curve, 0)).toBe(0);
    expect(valueAt(curve, 20)).toBeCloseTo(20);
    expect(valueAt(curve, 50)).toBe(50);
    expect(valueAt(curve, 80)).toBeCloseTo(80);
    expect(valueAt(at({ used: 2, nowMs: 20 })!, 60)).toBeNull();
  });
});
