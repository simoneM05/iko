import i18n from "i18next";
import { invoke } from "./transport";

/**
 * Tasks and reminders: commands in src-tauri/src/tasks.rs, storage and rules
 * in crates/thock-db/src/tasks.rs. A desktop bar writes the same table through
 * `thock --tasks`, so a list read earlier can be behind.
 */

export type TaskKind = "task" | "reminder";

export interface Task {
  id: number;
  kind: TaskKind;
  text: string;
  /** "YYYY-MM-DD", local. A reminder always has day and time. */
  dueDay: string | null;
  /** "HH:MM", local. */
  dueTime: string | null;
  createdAt: number;
  doneAt: number | null;
  /** When its notification was raised; moving the reminder clears it. */
  notifiedAt: number | null;
}

export interface TaskInput {
  kind: TaskKind;
  text: string;
  dueDay: string | null;
  dueTime: string | null;
}

const ERROR_KEYS: Record<string, string> = {
  TASK_TEXT_EMPTY: "views.tasks.errorTextEmpty",
  TASK_TEXT_TOO_LONG: "views.tasks.errorTextTooLong",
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
  /** Desktop only. Takes the reminders that are due: each is given to one
   *  caller only, which must raise its notification. */
  claimDue: () => invoke<Task[]>("tasks_claim_due"),
};
