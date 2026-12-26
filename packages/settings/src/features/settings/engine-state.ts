/** What the Engines page says about one engine, from what the app already
 *  knows: its plan limits, this month's turns, the channel it works with. */
import { BILLINGS, type Billing, type UsageRow } from "@thock/ipc/usage";
import { partsFromRows, type CostPart } from "@thock/chat/features/chat/cost-counter";
import { isFiveHours, windowLeft, type LimitRow } from "@thock/chat/features/chat/usage-limits";

/** Engines whose protocol carries the limits of the plan. */
export const SENDS_LIMITS: ReadonlySet<string> = new Set(["claude", "codex"]);

/** One engine's turns of the month: how most of them were paid, and the real
 *  spend. */
export interface EngineMonth {
  billing: Billing | null;
  spend: CostPart;
}

export function monthByEngine(rows: readonly UsageRow[]): Record<string, EngineMonth> {
  const groups = new Map<string, UsageRow[]>();
  for (const row of rows) groups.set(row.key, [...(groups.get(row.key) ?? []), row]);
  return Object.fromEntries(
    [...groups].map(([engine, own]) => {
      const parts = partsFromRows(own);
      const most = BILLINGS.reduce((best, billing) => (parts[billing].turns > parts[best].turns ? billing : best));
      return [engine, { billing: parts[most].turns > 0 ? most : null, spend: parts.spend }];
    }),
  );
}

/** How the engine's own configuration is paid; null = nobody has said yet. */
export function payOf(limits: readonly LimitRow[], month: EngineMonth | undefined): "subscription" | "api" | null {
  if (limits.length > 0 || month?.billing === "equivalent") return "subscription";
  return month?.billing === "spend" ? "api" : null;
}

const MINUTE = 60_000;
const DAY = 1440;

/** Length of a limit window in minutes; null when its id does not say. */
function windowMinutes(id: string): number | null {
  if (id === "five_hour") return 300;
  if (id.startsWith("seven_day")) return 7 * DAY;
  const codex = /^codex:.*:(\d+)$/.exec(id);
  return codex ? Number(codex[1]) : null;
}

/** Too early in a window, a few minutes of work would foretell its end. */
const MIN_SHARE = 0.1;

/** Whether the window is used up before its reset if use goes on like this;
 *  null when that cannot be told. */
export function runsOut(row: LimitRow, nowMs: number): boolean | null {
  const minutes = windowMinutes(row.window.id);
  if (minutes === null || row.expired || row.percent === null || row.window.resetsAt === null) return null;
  const share = 1 - (row.window.resetsAt * 1000 - nowMs) / (minutes * MINUTE);
  if (share < MIN_SHARE || share > 1) return null;
  return row.percent / share > 100;
}

/** Key of the sentence about the pace (`pages.engines.pace.*`), or null. */
export function paceKey(limits: readonly LimitRow[], nowMs: number): string | null {
  // A week kept for one model says nothing about the plan as a whole.
  const rows = limits.filter((row) => !row.window.id.startsWith("seven_day_"));
  const name = ({ window: { id } }: LimitRow) => (isFiveHours(id) ? "FiveHours" : windowMinutes(id) === 7 * DAY ? "Week" : "Other");
  const out = rows.find((row) => windowLeft(row).level === "out");
  if (out) return `out${name(out)}`;
  const verdicts = rows.map((row) => runsOut(row, nowMs));
  const soon = rows[verdicts.indexOf(true)];
  if (soon) return name(soon).replace(/^./, (letter) => letter.toLowerCase());
  return verdicts.includes(false) ? "fine" : null;
}
