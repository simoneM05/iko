import i18n from "@thock/i18n";
import { tasksIpc } from "@thock/ipc/tasks";
import {
  ensureNotificationPermission,
  getNotificationPreferences,
  sendOSNotification,
} from "@thock/chat/features/chat/notifications";
import { useTasks } from "./store";

export const REMINDER_CHECK_MS = 20_000;

/**
 * Raise the reminders that are due. A claimed reminder is never offered again
 * (to this window or to the bar), so nothing is claimed unless it can be
 * shown; with notifications off it stays for the bar, and in the page.
 */
export async function ringDueReminders(): Promise<void> {
  if (!(await getNotificationPreferences()).enabled) return;
  if (!(await ensureNotificationPermission())) return;
  const due = await tasksIpc.claimDue();
  if (due.length === 0) return;
  for (const task of due) {
    const shown = await sendOSNotification({
      title: i18n.t("views.tasks.notificationTitle"),
      body: task.text,
      tag: `task-${task.id}`,
      onClick: () => useTasks.getState().requestOpen(),
    });
    // Without the text: it is the user's. The page still lists it as overdue.
    if (!shown) console.warn(`[tasks] reminder ${task.id} could not be shown`);
  }
  await useTasks.getState().load();
}

/** Desktop main window only. Local reads, one at a time. */
export function startReminders(): () => void {
  let busy = false;
  const check = () => {
    if (busy) return;
    busy = true;
    ringDueReminders()
      .catch((error) => console.warn("[tasks] reminder check failed:", error))
      .finally(() => {
        busy = false;
      });
  };
  check();
  const timer = setInterval(check, REMINDER_CHECK_MS);
  return () => clearInterval(timer);
}
