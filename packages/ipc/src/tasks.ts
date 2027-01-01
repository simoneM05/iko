import i18n from "i18next";
import { invoke } from "./transport";

/**
 * Tasks and reminders: commands in src-tauri/src/tasks.rs, storage and rules
 * in crates/thock-db/src/tasks.rs. `kitsubi --tasks` writes the same table from
 * outside the app, so a list read earlier can be behind.
 */

/** Minutes before the hour. */
export type RemindBefore = 0 | 10 | 60;

/** The GitHub issue a task is about. */
export interface TaskIssue {
  workspacePath: string;
  number: number;
  title: string;
}

export interface Task {
  id: number;
  text: string;
  /** Markdown; "" is none. */
  notes: string;
  /** "YYYY-MM-DD", local. */
  dueDay: string | null;
  /** "HH:MM", local. */
  dueTime: string | null;
  /** null: no reminder. One always has a day and a time. */
  remindBefore: RemindBefore | null;
  issue: TaskIssue | null;
  createdAt: number;
  doneAt: number | null;
  /** When its notification was raised; moving the reminder clears it. */
  notifiedAt: number | null;
}

export interface TaskInput {
  text: string;
  dueDay: string | null;
  dueTime: string | null;
  remindBefore: RemindBefore | null;
  /** Left out, what is stored stays; the same for `issue`. */
  notes?: string;
  issue?: TaskIssue;
}

const ERROR_KEYS: Record<string, string> = {
  TASK_TEXT_EMPTY: "views.tasks.errorTextEmpty",
  TASK_TEXT_TOO_LONG: "views.tasks.errorTextTooLong",
  TASK_NOTES_TOO_LONG: "views.tasks.errorNotesTooLong",
  TASK_DAY_INVALID: "views.tasks.errorDayInvalid",
  TASK_TIME_INVALID: "views.tasks.errorTimeInvalid",
  TASK_DAY_MISSING: "views.tasks.errorDayMissing",
  TASK_REMINDER_NEEDS_WHEN: "views.tasks.errorNeedsWhen",
  TASK_REMINDER_PAST: "views.tasks.errorPast",
  TASK_NOT_FOUND: "views.tasks.errorNotFound",
};

/** Localized text of a tasks_* failure; an unknown one keeps its own text. */
export function taskErrorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const key = ERROR_KEYS[text];
  return key ? i18n.t(key) : text;
}

export const tasksIpc = {
  /** Open ones by day and time (no day last), then the newest done ones. */
  list: () => invoke<Task[]>("tasks_list"),
  add: (input: TaskInput) => invoke<Task>("tasks_add", { input }),
  update: (id: number, input: TaskInput) => invoke<Task>("tasks_update", { id, input }),
  setDone: (id: number, done: boolean) => invoke<void>("tasks_set_done", { id, done }),
  remove: (id: number) => invoke<void>("tasks_remove", { id }),
  /** Undo of `remove`: the task as it was read, with its id and its marks. */
  restore: (task: Task) => invoke<void>("tasks_restore", { task }),
  /** Desktop only. Takes the reminders that are due: each is given to one
   *  caller only, which must raise its notification. */
  claimDue: () => invoke<Task[]>("tasks_claim_due"),
};
