/**
 * How each plan limit moved inside its current window, kept across restarts.
 * Written only when a `rate_limits` event arrives (usage-limits.ts): nothing
 * here asks for a reading. In localStorage, because every reading already
 * comes through the page and all windows of the app share it.
 *
 * Holds percentages and times, nothing else. Only the current window of each
 * limit is kept, thinned to MAX_SAMPLES.
 */
import type { RateLimitsPayload } from "@thock/ipc/usage";
import { readStoredJson, writeStored } from "@thock/ipc/storage";
import type { Sample } from "./limit-forecast";

export const LIMIT_SAMPLES_KEY = "thock.limitSamples:v1";
export const MAX_SAMPLES = 96;
const MAX_SERIES = 24;
/** Codex counts the reset from "now": the same window moves by seconds. */
const SAME_RESET_SECONDS = 300;
const CLOCK_SLACK_MS = 60_000;
const KEEP_MS = 30 * 86_400_000;

export interface LimitSeries {
  engine: string;
  /** Window id (RateLimitWindow.id). */
  id: string;
  /** Unix seconds; null when the engine gave none. */
  resetsAt: number | null;
  /** Oldest first, never empty. */
  samples: Sample[];
}
export type LimitHistory = Record<string, LimitSeries>;

export const seriesKey = (engine: string, id: string) => `${engine}/${id}`;

const sameWindow = (a: number | null, b: number | null) =>
  a === b || (a !== null && b !== null && Math.abs(a - b) <= SAME_RESET_SECONDS);

/** One reading added to its series. The newest reading decides which window is
 *  the current one; a late one from another window is dropped. */
function addSample(prev: LimitSeries | undefined, next: LimitSeries, nowMs: number): LimitSeries {
  const [at, value] = next.samples[0]!;
  // Written by a clock that was ahead: they would block every later reading.
  const kept = (prev?.samples ?? []).filter(([seen]) => seen <= nowMs + CLOCK_SLACK_MS);
  const newest = kept[kept.length - 1];
  if (!prev || !newest) return next;
  if (!sameWindow(prev.resetsAt, next.resetsAt)) return at >= newest[0] ? next : { ...prev, samples: kept };
  // Without a window there is no curve to draw: the last figure is enough.
  if (next.resetsAt === null) return at >= newest[0] ? next : { ...prev, samples: kept };
  const samples = [...kept.filter(([seen]) => seen !== at), [at, value] as const].sort((a, b) => a[0] - b[0]);
  return { ...next, resetsAt: at >= newest[0] ? next.resetsAt : prev.resetsAt, samples: thin(samples) };
}

/** Over the cap the most crowded points go; the first and the last stay. */
function thin(samples: Sample[]): Sample[] {
  const out = [...samples];
  while (out.length > MAX_SAMPLES) {
    let closest = 1;
    for (let i = 2; i < out.length - 1; i++) {
      if (out[i + 1]![0] - out[i - 1]![0] < out[closest + 1]![0] - out[closest - 1]![0]) closest = i;
    }
    out.splice(closest, 1);
  }
  return out;
}

export function addReading(history: LimitHistory, payload: RateLimitsPayload, nowMs: number): LimitHistory {
  const out = { ...history };
  const at = Math.min(payload.receivedAt, nowMs);
  for (const { id, usedPercent, resetsAt } of payload.windows) {
    if (usedPercent === null) continue;
    const key = seriesKey(payload.engine, id);
    const value = Math.max(0, Math.min(100, usedPercent));
    out[key] = addSample(out[key], { engine: payload.engine, id, resetsAt, samples: [[at, value]] }, nowMs);
  }
  const lastAt = (series: LimitSeries) => series.samples[series.samples.length - 1]![0];
  return Object.fromEntries(
    Object.entries(out)
      .filter(([, series]) => nowMs - lastAt(series) < KEEP_MS)
      .sort(([, a], [, b]) => lastAt(b) - lastAt(a))
      .slice(0, MAX_SERIES),
  );
}

function parseSeries(value: unknown): LimitSeries | null {
  if (!value || typeof value !== "object") return null;
  const { engine, id, resetsAt, samples } = value as Record<string, unknown>;
  if (typeof engine !== "string" || typeof id !== "string" || !Array.isArray(samples)) return null;
  if (resetsAt !== null && !Number.isFinite(resetsAt)) return null;
  const valid = samples
    .filter((s): s is Sample => Array.isArray(s) && s.length === 2 && s.every(Number.isFinite))
    .sort((a, b) => a[0] - b[0]);
  return valid.length > 0 ? { engine, id, resetsAt: resetsAt as number | null, samples: valid } : null;
}

export function readLimitHistory(): LimitHistory {
  return (
    readStoredJson(LIMIT_SAMPLES_KEY, (value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return null;
      const out: LimitHistory = {};
      for (const item of Object.values(value)) {
        const series = parseSeries(item);
        if (series) out[seriesKey(series.engine, series.id)] = series;
      }
      return out;
    }) ?? {}
  );
}

/** Called for every `rate_limits` event the app receives. */
export function recordLimitReading(payload: RateLimitsPayload, nowMs = Date.now()): void {
  writeStored(LIMIT_SAMPLES_KEY, JSON.stringify(addReading(readLimitHistory(), payload, nowMs)));
}
