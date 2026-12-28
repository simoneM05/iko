import type { RateLimitsPayload, RateLimitWindow } from "@thock/ipc/usage";
import type { UiPrefs } from "@thock/ui/kit/ui-prefs";

/** When a notice may go out (Settings › General › Notifications). Plain logic. */

export function inQuietHours(hours: UiPrefs["notifyQuietHours"], at: Date): boolean {
  if (hours === "off") return false;
  const [from, to] = hours.split("-").map(Number);
  const hour = at.getHours();
  return hour >= from || hour < to;
}

/** The question a reply ends with, if it ends with one: its last line, from
 *  where that sentence starts. */
export function closingQuestion(text: string): string | null {
  const line = text.trim().split("\n").at(-1)!.replace(/^[\s>*#-]+/, "").replace(/[*_\s]+$/, "");
  if (!line.endsWith("?")) return null;
  return line.split(/(?<=[.!?])\s+/).at(-1)!.replace(/^[*_]+/, "");
}

export const LIMIT_NOTICE_STEPS = [80, 95] as const;

/** Step already announced per window: `<engine>/<window id>`. */
export type AnnouncedLimits = Record<string, { resetsAt: number | null; step: number }>;

/** Two reports of one window may differ by a few seconds. */
const SAME_WINDOW_S = 600;

/** The windows that just passed a step, each once until it resets. */
export function limitsToAnnounce(
  payload: RateLimitsPayload,
  announced: AnnouncedLimits,
  nowMs: number,
): { window: RateLimitWindow; step: number }[] {
  return payload.windows.flatMap((window) => {
    const { id, usedPercent, resetsAt } = window;
    if (id === "overage" || usedPercent === null || (resetsAt !== null && resetsAt * 1000 <= nowMs)) return [];
    const step = [...LIMIT_NOTICE_STEPS].reverse().find((value) => usedPercent >= value);
    if (step === undefined) return [];
    const before = announced[`${payload.engine}/${id}`];
    const same =
      before !== undefined &&
      (before.resetsAt === resetsAt ||
        (before.resetsAt !== null && resetsAt !== null && Math.abs(before.resetsAt - resetsAt) < SAME_WINDOW_S));
    return same && before.step >= step ? [] : [{ window, step }];
  });
}
