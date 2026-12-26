/**
 * What the Usage page draws, from the rows of `usage_summary`: the days of a
 * period, one series per AI, model or chat, and the month's spend so far.
 * Real spend, subscription equivalent and tokens are never summed together.
 */
import { ENGINE_COLORS } from "@thock/ui/components/foundations/icons/engine-brands";
import type { UsageRow } from "@thock/ipc/usage";
import { monthRange, rowTokens } from "@thock/chat/features/chat/cost-counter";
import { forecast, type Forecast, type Sample } from "@thock/chat/features/chat/limit-forecast";

export type UsagePeriod = "today" | "7d" | "30d";
/** What is counted: money paid, what a subscription would have cost, tokens. */
export type UsageMetric = "spend" | "equivalent" | "tokens";
export type UsageSplit = "engine" | "model" | "session";

const DAYS: Record<UsagePeriod, number> = { today: 1, "7d": 7, "30d": 30 };

/** [from, to) in Unix ms: whole local days ending with today. */
export function periodRange(period: UsagePeriod, nowMs: number): { fromMs: number; toMs: number } {
  const day = new Date(nowMs);
  const at = (shift: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + shift).getTime();
  return { fromMs: at(1 - DAYS[period]), toMs: at(1) };
}

/** The same stretch one period earlier, up to this time of the day: today is
 *  not over, so it is not compared with a whole day. */
export function previousRange(period: UsagePeriod, nowMs: number): { fromMs: number; toMs: number } {
  const now = new Date(nowMs);
  now.setDate(now.getDate() - DAYS[period]);
  return { fromMs: periodRange(period, now.getTime()).fromMs, toMs: now.getTime() };
}

export const dayKey = (at: Date) =>
  `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;

export function dateOf(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
}

/** Local "YYYY-MM-DD" keys of every day in the range, oldest first. */
export function daysOf(fromMs: number, toMs: number): string[] {
  const out: string[] = [];
  for (const d = new Date(fromMs); d.getTime() < toMs; d.setDate(d.getDate() + 1)) out.push(dayKey(d));
  return out;
}

/** A figure of the page: one day of a series, or a sum of them. */
export interface Amount {
  value: number;
  turns: number;
  /** Part of it comes from our price list. */
  estimated: boolean;
  /** Answers of a model without a price: their cost is unknown, not 0. */
  unpriced: number;
}
const NOTHING: Amount = { value: 0, turns: 0, estimated: false, unpriced: 0 };

export const sum = (amounts: readonly Amount[]): Amount =>
  amounts.reduce(
    (a, b) => ({ value: a.value + b.value, turns: a.turns + b.turns, estimated: a.estimated || b.estimated, unpriced: a.unpriced + b.unpriced }),
    NOTHING,
  );

export function amountOf(row: UsageRow, metric: UsageMetric): Amount {
  if (metric === "tokens") return { ...NOTHING, value: rowTokens(row), turns: row.turns };
  // Rows of an unknown billing count as spend, like in the database.
  const billing = row.billing === "equivalent" || row.billing === "local" ? row.billing : "spend";
  if (billing !== metric) return NOTHING;
  return {
    value: row.reportedCostUsd + row.estimatedCostUsd,
    turns: row.turns,
    estimated: row.estimatedCostUsd > 0,
    unpriced: row.unpricedTurns,
  };
}

export interface Series {
  id: string;
  /** Engine id; null for "the others" together. */
  engine: string | null;
  /** Engine, model or "<engine>/<sessionId>". */
  key: string;
  color: string;
  total: Amount;
  /** One per day of the period. */
  days: Amount[];
  /** Everything it did ran on this computer. */
  local: boolean;
}

/** Series with a colour of their own in the bars; the rest is one grey part. */
export const MAX_PARTS = 8;
const OTHERS_COLOR = "color-mix(in oklab, var(--foreground) 32%, transparent)";
/** Same engine, next series: the engine's colour, further into the page. */
const SHADES = [100, 58, 78, 40];
const shade = (engine: string, index: number) => {
  const color = ENGINE_COLORS[engine] ?? "#8e98a6";
  const share = SHADES[index % SHADES.length]!;
  return share === 100 ? color : `color-mix(in oklab, ${color} ${share}%, var(--usage-base))`;
};

/** Largest first. Takes `perDay` rows, which name their day and engine. */
export function seriesOf(rows: readonly UsageRow[], days: readonly string[], metric: UsageMetric): Series[] {
  const index = new Map(days.map((day, i) => [day, i]));
  const byId = new Map<string, Series>();
  for (const row of rows) {
    const amount = amountOf(row, metric);
    const day = index.get(row.day ?? "");
    if (amount.turns === 0 || day === undefined) continue;
    const engine = row.engine ?? row.key;
    const id = `${engine}|${row.key}`;
    const series = byId.get(id) ?? { id, engine, key: row.key, color: "", total: NOTHING, days: days.map(() => NOTHING), local: true };
    series.days[day] = sum([series.days[day]!, amount]);
    series.total = sum([series.total, amount]);
    series.local &&= row.billing === "local";
    byId.set(id, series);
  }
  const seen: Record<string, number> = {};
  return [...byId.values()]
    .sort((a, b) => b.total.value - a.total.value || b.total.turns - a.total.turns || a.id.localeCompare(b.id))
    .map((series) => {
      const engine = series.engine!;
      seen[engine] = (seen[engine] ?? -1) + 1;
      return { ...series, color: shade(engine, seen[engine]!) };
    });
}

/** The series the bars show: the last part gathers what has no room. */
export function partsOf(series: readonly Series[]): Series[] {
  if (series.length <= MAX_PARTS) return [...series];
  const rest = series.slice(MAX_PARTS - 1);
  return [
    ...series.slice(0, MAX_PARTS - 1),
    {
      id: "others",
      engine: null,
      key: "",
      color: OTHERS_COLOR,
      total: sum(rest.map((s) => s.total)),
      days: rest[0]!.days.map((_, i) => sum(rest.map((s) => s.days[i]!))),
      local: false,
    },
  ];
}

/** How much more or less than before, in percent; null without a before. */
export function changeFrom(now: number, before: number): number | null {
  return before > 0 && now > 0 ? Math.round((now / before - 1) * 100) : null;
}

// ---- the month

export interface MonthSpend {
  total: Amount;
  startMs: number;
  endMs: number;
  /** Spent by the end of each day that had any, today's as of now. */
  samples: Sample[];
}

/** `rows`: the month's rows by day. */
export function monthSpend(rows: readonly UsageRow[], nowMs: number): MonthSpend {
  const now = new Date(nowMs);
  const startMs = monthRange(nowMs).fromMs;
  const endMs = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime();
  const byDay = new Map<string, Amount>();
  for (const row of rows) byDay.set(row.key, sum([byDay.get(row.key) ?? NOTHING, amountOf(row, "spend")]));
  let total = NOTHING;
  const samples: Sample[] = [];
  for (const key of daysOf(startMs, nowMs + 1)) {
    total = sum([total, byDay.get(key) ?? NOTHING]);
    const next = dateOf(key);
    next.setDate(next.getDate() + 1);
    samples.push([Math.min(next.getTime(), nowMs), total.value]);
  }
  return { total, startMs, endMs, samples };
}

export function monthForecast(month: MonthSpend, budget: number | null, nowMs: number): Forecast | null {
  return forecast({ used: month.total.value, limit: budget, startMs: month.startMs, endMs: month.endMs, nowMs, samples: month.samples, minSamples: 0 });
}
