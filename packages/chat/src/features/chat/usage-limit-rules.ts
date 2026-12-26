import type { RateLimitsPayload, RateLimitWindow } from "@thock/ipc/usage";
import { clockOptions } from "@thock/ui/kit/clock";

/**
 * Plan-limit rules (ticket #7, top-bar icon #110): colour levels, which
 * windows to show, the all-engines overview and the reset wording. Plain
 * functions over `rate_limits` snapshots: no store, no IPC, so node tests can
 * import them directly. usage-limits.ts re-exports everything.
 */

/* ------------------------------------------------------------ meter rules */

/** Use from which the context meter turns amber, then red (docs/ricerca/design/conversazione.md §context). The
 *  composer re-exports them next to `contextLevel`. */
export const CONTEXT_WARN_PCT = 70;
export const CONTEXT_FULL_PCT = 85;

export type LimitLevel = "normal" | "warn" | "full";

/** Percent used now: a window whose reset time has passed starts over. */
export function effectivePercent(window: RateLimitWindow, nowMs: number): number | null {
  if (window.resetsAt !== null && window.resetsAt * 1000 <= nowMs) return 0;
  return window.usedPercent === null ? null : Math.max(0, Math.min(100, window.usedPercent));
}

/** Colour level: the percentage, raised by Claude's own warning status. */
export function limitLevel(window: RateLimitWindow, nowMs: number): LimitLevel {
  const pct = effectivePercent(window, nowMs) ?? 0;
  const expired = window.resetsAt !== null && window.resetsAt * 1000 <= nowMs;
  if (!expired && window.status === "rejected") return "full";
  if (pct >= CONTEXT_FULL_PCT) return "full";
  if (pct >= CONTEXT_WARN_PCT) return "warn";
  if (!expired && window.status === "allowed_warning") return "warn";
  return "normal";
}

/** The two windows the status-row meter shows, in order: 5 hours, 7 days. */
export function meterWindows(payload: RateLimitsPayload | undefined): RateLimitWindow[] {
  if (!payload) return [];
  return ["five_hour", "seven_day"].flatMap((id) => {
    const w = payload.windows.find((candidate) => candidate.id === id);
    return w ? [w] : [];
  });
}

/** Status-row rule (#110, the only mode left): nothing without data, then
 *  only once a window is worth watching (≥ 70% or a warning/rejected
 *  status). The top-bar icon shows every window all the time. */
export function limitsMeterVisible(windows: RateLimitWindow[], nowMs: number): boolean {
  return windows.some((w) => limitLevel(w, nowMs) !== "normal");
}

const LEVEL_RANK: Record<LimitLevel, number> = { normal: 0, warn: 1, full: 2 };

/** The more urgent of two levels. */
export function worseLevel(a: LimitLevel, b: LimitLevel): LimitLevel {
  return LEVEL_RANK[b] > LEVEL_RANK[a] ? b : a;
}

export interface LimitRow {
  window: RateLimitWindow;
  /** Percent used now (0 past the reset); null when the engine gave none. */
  percent: number | null;
  level: LimitLevel;
  /** The reset time has passed: the row reads "azzerato alle HH:MM". */
  expired: boolean;
}

export interface EngineLimits {
  engine: string;
  /** Every window of the engine, in popover order (sortWindows). */
  rows: LimitRow[];
}

export interface LimitsOverview {
  /** What the closed icon shows: the highest percent among all windows of
   *  all engines and the most urgent level among them (a warning status on
   *  a lower window still colours the ring). Null before any data. */
  peak: { percent: number | null; level: LimitLevel } | null;
  /** Only the engines that sent limits in this session, by engine id. */
  engines: EngineLimits[];
}

/** Top-bar icon (#110): every engine's latest snapshot at `nowMs`. */
export function limitsOverview(
  byEngine: Record<string, RateLimitsPayload>,
  nowMs: number,
): LimitsOverview {
  const engines: EngineLimits[] = Object.keys(byEngine)
    .sort()
    .map((engine) => ({
      engine,
      rows: sortWindows(byEngine[engine].windows).map((window) => ({
        window,
        percent: effectivePercent(window, nowMs),
        level: limitLevel(window, nowMs),
        expired: window.resetsAt !== null && window.resetsAt * 1000 <= nowMs,
      })),
    }))
    .filter((e) => e.rows.length > 0);
  const rows = engines.flatMap((e) => e.rows);
  if (rows.length === 0) return { peak: null, engines: [] };
  let percent: number | null = null;
  let level: LimitLevel = "normal";
  for (const row of rows) {
    if (row.percent !== null) percent = Math.max(percent ?? 0, row.percent);
    level = worseLevel(level, row.level);
  }
  return { peak: { percent, level }, engines };
}

/* ------------------------------------------------------- what is left */

/** Percent left from which a limit reads "nearly finished" (amber). */
export const LIMIT_LOW_LEFT_PCT = 20;

export type LeftLevel = "normal" | "low" | "out";

export interface Left {
  /** Percent still available; null when the engine gave no figure. */
  percent: number | null;
  level: LeftLevel;
}

/** One window told from the other side: how much is left of it. */
export function windowLeft(row: LimitRow): Left {
  const percent = row.percent === null ? null : Math.max(0, 100 - Math.round(row.percent));
  // "Rejected" on the paid extra usage means it is off, not that it ran out.
  const rejected = !row.expired && row.window.status === "rejected" && row.window.id !== "overage";
  if (percent === 0 || rejected) return { percent: 0, level: "out" };
  const warned = !row.expired && row.window.status === "allowed_warning";
  if (warned || (percent !== null && percent <= LIMIT_LOW_LEFT_PCT)) return { percent, level: "low" };
  return { percent, level: "normal" };
}

/** The extra usage never counts, a week reserved to one model only while
 *  that model is in use. */
function counts({ window: { id } }: LimitRow, model: string): boolean {
  if (id === "overage") return false;
  return !id.startsWith("seven_day_") || model.toLowerCase().includes(id.slice("seven_day_".length));
}

export const isFiveHours = (id: string) => id === "five_hour" || /^codex:.*:300$/.test(id);

/** How long a window lasts, in ms; null when its id does not say. */
export function windowLength(id: string): number | null {
  if (id === "five_hour") return 5 * 3_600_000;
  if (id.startsWith("seven_day")) return 7 * 86_400_000;
  const minutes = Number(/^codex:.*:(\d+)$/.exec(id)?.[1] ?? 0);
  return minutes > 0 ? minutes * 60_000 : null;
}

/** The window the tray and its panel are about: the 5 hours, else the
 *  shortest the plan has. */
export function mainWindow(engine: EngineLimits | undefined): LimitRow | null {
  const rows = engine?.rows.filter((row) => row.window.id !== "overage") ?? [];
  return rows.find((row) => isFiveHours(row.window.id)) ?? rows[0] ?? null;
}

/** The windows beside the main one (the weeks): always worth a look. */
export function otherWindows(engine: EngineLimits | undefined): LimitRow[] {
  const main = mainWindow(engine);
  return engine?.rows.filter((row) => row !== main && row.window.id !== "overage") ?? [];
}

/** Another window that is about to stop the plan, or already does: the main
 *  one alone would say there is room. */
export function pressingWindow(engine: EngineLimits | undefined, model = ""): LimitRow | null {
  const main = mainWindow(engine);
  const others = (engine?.rows ?? []).filter((row) => row !== main && counts(row, model));
  return (
    others.find((row) => windowLeft(row).level === "out") ?? others.find((row) => windowLeft(row).level === "low") ?? null
  );
}

/** "2 h 24 min" to the reset within a day; null further away or once past. */
export function timeToReset(resetsAt: number | null, nowMs: number): string | null {
  if (resetsAt === null) return null;
  const minutes = Math.ceil((resetsAt * 1000 - nowMs) / 60_000);
  if (minutes <= 0 || minutes >= 24 * 60) return null;
  const hours = Math.floor(minutes / 60);
  return [hours ? `${hours} h` : "", minutes % 60 ? `${minutes % 60} min` : ""].filter(Boolean).join(" ");
}

/** The engine in one figure: its tightest window. */
export function engineLeft(engine: EngineLimits, model = ""): Left {
  let tightest: Left = { percent: null, level: "normal" };
  const rank: Record<LeftLevel, number> = { normal: 0, low: 1, out: 2 };
  for (const row of engine.rows.filter((candidate) => counts(candidate, model))) {
    const left = windowLeft(row);
    if (rank[left.level] > rank[tightest.level]) tightest = { ...left, percent: min(left.percent, tightest.percent) };
    else tightest = { ...tightest, percent: min(left.percent, tightest.percent) };
  }
  return tightest;
}

/** Margin after the reset: the plan's clock and this one may differ. */
const RESET_MARGIN_MS = 30_000;

/** The limit is used up and this is when a message can leave again (epoch
 *  ms). Null when there is room, when the CLI gave no time, and when the paid
 *  extra usage would take the message now. */
export function limitBackAt(payload: RateLimitsPayload | undefined, model: string, nowMs: number): number | null {
  if (!payload) return null;
  const engine = limitsOverview({ engine: payload }, nowMs).engines[0];
  if (!engine || engineLeft(engine, model).level !== "out") return null;
  let back = 0;
  for (const row of engine.rows) {
    const { id, status, resetsAt } = row.window;
    if (id === "overage") {
      if (!row.expired && (status === "allowed" || status === "allowed_warning")) return null;
      continue;
    }
    // Out on its own: a window for another model does not hold this one.
    if (engineLeft({ engine: engine.engine, rows: [row] }, model).level !== "out") continue;
    if (resetsAt === null) return null;
    back = Math.max(back, resetsAt * 1000 + RESET_MARGIN_MS);
  }
  return back || null;
}

/** "14:30" today, "lun 14:30" on another day. */
export function formatClock(atMs: number, nowMs: number, locale: string): string {
  const at = new Date(atMs);
  const today = sameLocalDay(at, new Date(nowMs));
  return new Intl.DateTimeFormat(locale, {
    ...(today ? {} : { weekday: "short" }),
    hour: "2-digit",
    minute: "2-digit",
    ...clockOptions(),
  }).format(at);
}

function min(a: number | null, b: number | null): number | null {
  return a === null ? b : b === null ? a : Math.min(a, b);
}

/** Popover order: 5 hours, week, model-scoped weeks, then the rest. */
export function sortWindows(windows: RateLimitWindow[]): RateLimitWindow[] {
  const rank = (id: string) =>
    id === "five_hour" ? 0 : id === "seven_day" ? 1 : id.startsWith("seven_day_") ? 2 : 3;
  // Codex ids end in the window length in minutes (`codex:<limit>:300`,
  // `codex:<limit>:10080`): compare that as a number, so 5h comes before the
  // week as it does for Claude (as text, "10080" sorts before "300").
  const minutes = (id: string) => {
    const m = /^(codex:.*:)(\d+)$/.exec(id);
    return m ? { prefix: m[1], mins: Number(m[2]) } : null;
  };
  return [...windows].sort((a, b) => {
    const byRank = rank(a.id) - rank(b.id);
    if (byRank) return byRank;
    const ma = minutes(a.id);
    const mb = minutes(b.id);
    if (ma && mb && ma.prefix === mb.prefix) return ma.mins - mb.mins;
    return a.id.localeCompare(b.id);
  });
}

type T = (key: string, options?: Record<string, unknown>) => string;

/** Human label of a window id (see RateLimitWindow.id for the shapes). */
export function windowLabel(id: string, t: T): string {
  if (id === "five_hour") return t("usage.window5h");
  if (id === "seven_day") return t("usage.windowWeek");
  if (id === "overage") return t("usage.windowOverage");
  if (id.startsWith("seven_day_")) {
    const model = id.slice("seven_day_".length);
    return t("usage.windowWeekModel", { model: model.charAt(0).toUpperCase() + model.slice(1) });
  }
  const codex = /^codex:.*:(\d+)$/.exec(id);
  if (codex) {
    const mins = Number(codex[1]);
    if (mins % 1440 === 0) return t("usage.windowDays", { count: mins / 1440 });
    if (mins % 60 === 0) return t("usage.windowHours", { count: mins / 60 });
    return t("usage.windowMinutes", { count: mins });
  }
  return id;
}

/* ------------------------------------------------------------- formatting */

function sameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** "si azzera alle 14:30" today, "si azzera lunedì 10:00" within a week,
 *  a date further out; once passed, "azzerato alle 14:30" (or with its day)
 *  until a turn brings the new figure; "" when the engine gave no reset. */
export function formatResetTime(
  resetsAt: number | null,
  nowMs: number,
  locale: string,
  t: T,
): string {
  if (resetsAt === null) return "";
  const at = new Date(resetsAt * 1000);
  const now = new Date(nowMs);
  const past = at.getTime() <= nowMs;
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", ...clockOptions() }).format(at);
  if (sameLocalDay(at, now)) return t(past ? "usage.resetDoneAt" : "usage.resetsAt", { time });
  const withinWeek = Math.abs(at.getTime() - nowMs) < 6.5 * 24 * 3600 * 1000;
  const day = new Intl.DateTimeFormat(
    locale,
    withinWeek ? { weekday: "long" } : { day: "numeric", month: "short" },
  ).format(at);
  return t(past ? "usage.resetDoneOn" : "usage.resetsOn", { day, time });
}
