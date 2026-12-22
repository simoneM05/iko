import type { Task } from "@thock/ipc/tasks";

/** Days and times are the user's local calendar, as the backend stores them. */

export type TaskGroup = "overdue" | "today" | "upcoming" | "noDay" | "done";
export const TASK_GROUPS: readonly TaskGroup[] = ["overdue", "today", "upcoming", "noDay", "done"];

const pad = (n: number) => String(n).padStart(2, "0");

export function localDay(date: Date, addDays = 0): string {
  // Built from the parts: adding 24 hours lands on the wrong day across a clock change.
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + addDays);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function localTime(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** "9", "930", "9:30", "9.30" and "09:30" are times, "" is no time, anything else
 *  is null. The same rule as the bar's `Model.js`. */
export function parseTime(text: string): string | null {
  const s = text.trim();
  if (!s) return "";
  const m = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(s) ?? /^(\d{1,2})(\d{2})$/.exec(s);
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2] ?? 0);
  return hours < 24 && minutes < 60 ? `${pad(hours)}:${pad(minutes)}` : null;
}

/** What a new reminder starts from: the next full hour. */
export function nextHour(now: Date): { day: string; time: string } {
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1);
  return { day: localDay(at), time: localTime(at) };
}

export function groupOf(task: Task, now: Date): TaskGroup {
  if (task.doneAt !== null) return "done";
  if (!task.dueDay) return "noDay";
  const today = localDay(now);
  if (task.dueDay < today) return "overdue";
  if (task.dueDay > today) return "upcoming";
  return task.dueTime && task.dueTime < localTime(now) ? "overdue" : "today";
}

/** Keeps the order the backend gave inside each group. */
export function groupTasks(tasks: readonly Task[], now: Date): Record<TaskGroup, Task[]> {
  const groups: Record<TaskGroup, Task[]> = { overdue: [], today: [], upcoming: [], noDay: [], done: [] };
  for (const task of tasks) groups[groupOf(task, now)].push(task);
  return groups;
}

/** The week that starts today, as the bar's strip shows it. */
export function nextDays(now: Date): string[] {
  return Array.from({ length: 7 }, (_, i) => localDay(now, i));
}

/** "Today 09:00", "Fri 9 Jan", "9 Jan 2028 09:00". */
export function whenText(
  task: Pick<Task, "dueDay" | "dueTime">,
  now: Date,
  lang: string,
  words: { today: string; tomorrow: string },
): string {
  if (!task.dueDay) return "";
  const [y = 0, m = 1, d = 1] = task.dueDay.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const day =
    task.dueDay === localDay(now)
      ? words.today
      : task.dueDay === localDay(now, 1)
        ? words.tomorrow
        : date.toLocaleDateString(lang, {
            day: "numeric",
            month: "short",
            ...(y === now.getFullYear() ? { weekday: "short" } : { year: "numeric" }),
          });
  return task.dueTime ? `${day} ${task.dueTime}` : day;
}
