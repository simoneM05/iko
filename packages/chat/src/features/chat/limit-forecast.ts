/**
 * Where a growing figure is heading: a plan limit inside its window, or the
 * month's spend against a budget. Pure maths over [start, end): x is the share
 * of the window in 0–100, y stays in the figure's own unit.
 *
 * The forecast is the average pace since the window started, not the last
 * minutes: it moves slowly and never promises more than the data holds.
 */

/** [epoch ms, figure at that moment]. */
export type Sample = readonly [atMs: number, value: number];
export type Point = readonly [x: number, y: number];

/** Fewer readings than this say less than the straight average line. */
export const MIN_SAMPLES = 3;
/** Under this share of the window the average pace is noise. */
const EARLY_SHARE = 0.05;
/** A stop this close to the reset is not worth announcing. */
const NEAR_END = 2;

export interface ForecastInput {
  used: number;
  /** Figure at which one has to wait (or the budget); null = none. */
  limit: number | null;
  startMs: number;
  endMs: number;
  nowMs: number;
  samples?: readonly Sample[];
  minSamples?: number;
  /** The source says the limit is hit, whatever the figure reads. */
  blocked?: boolean;
}

export interface Forecast {
  /** Now, as x. */
  now: number;
  used: number;
  /** From the start of the window to now, oldest first. */
  points: Point[];
  /** Figure at the end of the window at this pace; null when it is too early. */
  end: number | null;
  /** Where the limit is (or was) reached, as x; null when it is not. */
  hit: number | null;
  /** The limit is reached already. */
  full: boolean;
}

/** Null when there is no window to draw in: its ends are unknown or wrong, it
 *  is over, or the clock is behind its start. */
export function forecast({ used, limit, startMs, endMs, nowMs, samples = [], minSamples = MIN_SAMPLES, blocked = false }: ForecastInput): Forecast | null {
  const span = endMs - startMs;
  if (![used, startMs, endMs, nowMs].every(Number.isFinite) || span <= 0 || nowMs < startMs || nowMs >= endMs) return null;
  const x = (ms: number) => ((ms - startMs) / span) * 100;
  const now = x(nowMs);
  const seen = samples
    .filter(([at, value]) => Number.isFinite(value) && value >= 0 && at > startMs && at <= nowMs)
    .sort((a, b) => a[0] - b[0]);
  const points: Point[] = [[0, 0]];
  if (seen.length >= minSamples) for (const [at, value] of seen) points.push([x(at), value]);
  if (points[points.length - 1]![0] < now) points.push([now, used]);
  else points[points.length - 1] = [now, used];

  const full = blocked || (limit !== null && used >= limit);
  if (full) {
    const reached = limit === null ? undefined : crossing(points, limit);
    return { now, used, points, end: null, hit: reached ?? now, full };
  }
  if (nowMs - startMs < span * EARLY_SHARE) return { now, used, points, end: null, hit: null, full };
  const end = (used / now) * 100;
  const hit = limit !== null && end > limit ? (now * limit) / used : null;
  return { now, used, points, end, hit: hit !== null && 100 - hit >= NEAR_END ? hit : null, full };
}

/** First x at which the line gets to `limit`. */
function crossing(points: readonly Point[], limit: number): number | undefined {
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    if (b[1] >= limit) return b[1] === a[1] ? a[0] : a[0] + ((b[0] - a[0]) * (limit - a[1])) / (b[1] - a[1]);
  }
  return undefined;
}

/** The figure at x: measured before now, at the average pace after it; null
 *  where nothing is forecast. */
export function valueAt(curve: Forecast, x: number): number | null {
  if (x > curve.now) return curve.end === null ? null : (curve.end * x) / 100;
  for (let i = 1; i < curve.points.length; i++) {
    const [a, b] = [curve.points[i - 1]!, curve.points[i]!];
    if (x <= b[0]) return b[0] === a[0] ? b[1] : a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
  }
  return curve.used;
}
