import { getCurrentWindow } from "@tauri-apps/api/window";
import { ipc } from "@thock/ipc";
import { IS_WINDOWS, isWeb } from "@thock/ipc/platform";
import { readUiPrefs, subscribeUiPrefs } from "@thock/ui/kit/ui-prefs";
import { hasPendingUserInput } from "./auto-compact-context";
import { useChatStore, type ChatStore } from "./store";

/**
 * What the computer shows or does because agents are at work: the number on
 * the app icon and staying awake (Settings › General). Driven by the store,
 * without timers of its own beyond a short pause that groups changes.
 */

const SETTLE_MS = 400;

/** Chats that wait for the user: a question or permission open, a plan to
 *  approve, or a reply not seen yet. */
export function waitingChatCount(
  state: Pick<ChatStore, "bySession" | "unseen" | "pendingPlanReviewsByKey">,
): number {
  const keys = new Set([...Object.keys(state.unseen), ...Object.keys(state.pendingPlanReviewsByKey)]);
  for (const [key, session] of Object.entries(state.bySession)) {
    if (!keys.has(key) && hasPendingUserInput(session.messages)) keys.add(key);
  }
  return keys.size;
}

let started = false;

/** Main window of the desktop app only: once. */
export function startAppPresence(): void {
  if (started || isWeb) return;
  try {
    if (getCurrentWindow().label !== "main") return;
  } catch {
    return;
  }
  started = true;

  let badge = 0;
  let awake = false;
  const apply = () => {
    const prefs = readUiPrefs();
    const state = useChatStore.getState();
    // Windows has no number on the icon: the row is not there either.
    const count = !IS_WINDOWS && prefs.notifyBadge ? waitingChatCount(state) : 0;
    if (count !== badge) {
      badge = count;
      void getCurrentWindow()
        .setBadgeCount(count || undefined)
        .catch((error: unknown) => console.warn("[presence] could not set the number on the icon:", error));
    }
    const working = prefs.keepAwake && Object.keys(state.streamingByKey).length > 0;
    if (working !== awake) {
      awake = working;
      void ipc
        .keepAwake(working)
        .catch((error: unknown) => console.warn("[presence] could not change the sleep request:", error));
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      apply();
    }, SETTLE_MS);
  };
  useChatStore.subscribe(schedule);
  subscribeUiPrefs(schedule);
}
