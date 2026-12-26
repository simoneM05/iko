/**
 * The plan limits the Usage page can draw: what the engines sent since the app
 * started, plus the last reading kept from before. Nothing is asked for here.
 */
import type { RateLimitsPayload, RateLimitWindow } from "@thock/ipc/usage";
import { forecast, type Forecast } from "@thock/chat/features/chat/limit-forecast";
import { seriesKey, type LimitHistory } from "@thock/chat/features/chat/limit-samples";
import { effectivePercent, isFiveHours, sortWindows, windowLength } from "@thock/chat/features/chat/usage-limit-rules";

/** How the page talks about a window. */
export type LimitKind = "five" | "week" | "model" | "other";

export interface PlanLimit {
  /** "<engine>/<window id>". */
  key: string;
  engine: string;
  window: RateLimitWindow;
  kind: LimitKind;
  /** Percent used now; 0 once the reset has passed. */
  used: number;
  /** The reset has passed and no new reading arrived. */
  over: boolean;
  startMs: number | null;
  endMs: number | null;
  /** Null when the start or the reset is unknown, or the window is over. */
  curve: Forecast | null;
}

const kindOf = (id: string): LimitKind => {
  if (isFiveHours(id)) return "five";
  if (id === "seven_day" || /^codex:.*:10080$/.test(id)) return "week";
  return id.startsWith("seven_day_") ? "model" : "other";
};

/** `engines`: the ids to show, in order. */
export function planLimits(live: Record<string, RateLimitsPayload>, history: LimitHistory, engines: readonly string[], nowMs: number): PlanLimit[] {
  return engines.flatMap((engine) => {
    const windows = new Map<string, RateLimitWindow>();
    for (const series of Object.values(history)) {
      if (series.engine !== engine) continue;
      windows.set(series.id, { id: series.id, resetsAt: series.resetsAt, usedPercent: series.samples[series.samples.length - 1]![1] });
    }
    for (const window of live[engine]?.windows ?? []) {
      // A window without a figure does not hide the last one that had it.
      const known = windows.get(window.id);
      const usedPercent = window.usedPercent ?? (known && known.resetsAt === window.resetsAt ? known.usedPercent : null);
      windows.set(window.id, { ...window, usedPercent });
    }
    return sortWindows([...windows.values()]).flatMap((window): PlanLimit[] => {
      const over = window.resetsAt !== null && window.resetsAt * 1000 <= nowMs;
      // "Rejected" on the paid extra usage means it is off, not that it ran out.
      const blocked = !over && window.status === "rejected" && window.id !== "overage";
      const percent = effectivePercent(window, nowMs) ?? (blocked ? 100 : null);
      if (percent === null) return [];
      const length = windowLength(window.id);
      const endMs = window.resetsAt === null ? null : window.resetsAt * 1000;
      const startMs = endMs === null || length === null ? null : endMs - length;
      const curve =
        startMs === null || endMs === null
          ? null
          : forecast({ used: percent, limit: 100, startMs, endMs, nowMs, blocked, samples: history[seriesKey(engine, window.id)]?.samples });
      return [{ key: seriesKey(engine, window.id), engine, window, kind: kindOf(window.id), used: percent, over, startMs, endMs, curve }];
    });
  });
}
