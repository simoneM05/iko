import type { RemindBefore, Task, TaskInput } from "@thock/ipc/tasks";
import { localDay, whenText } from "../due";

/** Where the Tasks page keeps an open task. "later" is a later date, or none. */
export type Place = "today" | "tomorrow" | "later";
export const PLACES: readonly Place[] = ["today", "tomorrow", "later"];

/** When a task is for, and when it calls. */
export type Plan = Pick<Task, "dueDay" | "dueTime" | "remindBefore">;

export const isOverdue = (task: Pick<Task, "dueDay">, now: Date) => task.dueDay !== null && task.dueDay < localDay(now);

/** An overdue task is still to do today. */
export function placeOf(task: Pick<Task, "dueDay">, now: Date): Place {
  if (task.dueDay === null || task.dueDay > localDay(now, 1)) return "later";
  return task.dueDay > localDay(now) ? "tomorrow" : "today";
}

export const dayOf = (place: Place, now: Date): string | null =>
  place === "later" ? null : localDay(now, place === "tomorrow" ? 1 : 0);

/** Keeps the order of the backend inside each group: by day (so the overdue
 *  ones first), then by hour, then those with no hour. */
export function pageGroups(tasks: readonly Task[], now: Date): Record<Place | "done", Task[]> {
  const groups: Record<Place | "done", Task[]> = { today: [], tomorrow: [], later: [], done: [] };
  for (const task of tasks) groups[task.doneAt === null ? placeOf(task, now) : "done"].push(task);
  return groups;
}

/** The backend refuses a reminder whose moment has passed; the minute that is
 *  running is still fine. */
function calls({ dueDay, dueTime, remindBefore }: Plan, now: Date): boolean {
  if (!dueDay || !dueTime || remindBefore === null) return false;
  const [year = 0, month = 1, day = 1] = dueDay.split("-").map(Number);
  const [hours = 0, minutes = 0] = dueTime.split(":").map(Number);
  const minute = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
  return new Date(year, month - 1, day, hours, minutes - remindBefore) >= minute;
}

/** Drops a reminder that could no longer call, never the hour. */
const plan = (dueDay: string | null, dueTime: string | null, remindBefore: RemindBefore | null, now: Date): Plan => {
  const next = { dueDay, dueTime, remindBefore };
  return calls(next, now) ? next : { ...next, remindBefore: null };
};

/** Today and Tomorrow change only the day; Later has no hour, so no reminder. */
export function moveTo(task: Plan, place: Place, now: Date): Plan {
  const day = dayOf(place, now);
  return day ? plan(day, task.dueTime, task.remindBefore, now) : { dueDay: null, dueTime: null, remindBefore: null };
}

export const withDate = (task: Plan, day: string | null, now: Date): Plan =>
  day ? plan(day, task.dueTime, task.remindBefore, now) : moveTo(task, "later", now);

/** An hour given to an overdue task is an hour of today. */
const dayAhead = (task: Plan, now: Date) => (isOverdue(task, now) ? localDay(now) : task.dueDay);

export const withTime = (task: Plan, time: string | null, now: Date): Plan =>
  time ? plan(dayAhead(task, now), time, task.remindBefore, now) : { dueDay: task.dueDay, dueTime: null, remindBefore: null };

/** As asked, even when it is too late: the backend says so. */
export const withReminder = (task: Plan, remindBefore: RemindBefore | null, now: Date): Plan => ({
  dueDay: remindBefore === null ? task.dueDay : dayAhead(task, now),
  dueTime: task.dueTime,
  remindBefore,
});

/** The task as it is, with some of it changed. Notes and issue stay by themselves. */
export const inputOf = (task: Task, change: Partial<TaskInput>): TaskInput => ({
  text: task.text,
  dueDay: task.dueDay,
  dueTime: task.dueTime,
  remindBefore: task.remindBefore,
  ...change,
});

/** The first thing the notes say, without the mark of a list or a heading. */
export function firstLine(notes: string): string {
  const line = notes.split("\n").find((l) => l.trim()) ?? "";
  return line.trim().replace(/^(?:[-*+]\s+(?:\[[ xX]\]\s+)?|#{1,6}\s+|>\s+)/, "");
}

/** What a row says on its right: the group already says the day. */
export function rowWhen(task: Task, now: Date, lang: string, fromYesterday: string): string {
  if (task.doneAt !== null) return "";
  const day = () => whenText({ dueDay: task.dueDay, dueTime: null }, now, lang, { today: "", tomorrow: "" });
  if (isOverdue(task, now)) return task.dueDay === localDay(now, -1) ? fromYesterday : day();
  if (placeOf(task, now) !== "later") return task.dueTime ?? "";
  return [day(), task.dueTime].filter(Boolean).join(", ");
}

/** Every half hour, and the one it has if it is another. */
export function hourChoices(current: string | null): string[] {
  const hours = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
  return current && !hours.includes(current) ? [...hours, current].sort() : hours;
}
