import type { AgentRequest } from "@thock/workbench/features/agent-requests";
import { wordsOf } from "./agent-request-words";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import {
  isPermissionGranted,
  requestPermission,
  removeActive,
  onAction,
} from "@tauri-apps/plugin-notification";
import { isWeb } from "@thock/ipc/platform";
import { ipc, type AppSettings } from "@thock/ipc";
import { sessionKey, useChatStore } from "./store";
import { useSplitStore } from "./split/store";
import { listPanes } from "./split/tree";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
import i18n from "@thock/i18n";
import { sessionTitle } from "@thock/ipc/session-title";
import type { RateLimitsPayload } from "@thock/ipc/usage";
import { readStoredJson, writeStored } from "@thock/ipc/storage";
import { readUiPrefs } from "@thock/ui/kit/ui-prefs";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { hasPendingUserInput } from "./auto-compact-context";
import { closingQuestion, inQuietHours, limitsToAnnounce, type AnnouncedLimits } from "./notice-rules";
import { playNoticeSound } from "./notice-sound";
import { formatResetTime, windowLabel } from "./usage-limit-rules";

/**
 * Cached notification settings: avoids awaiting IPC on every session event.
 * All notices default to on; kept in sync with settings updates.
 */
let cachedSettings: Partial<AppSettings> | null = null;
let actionListenerInstalled = false;
let nextNotificationId = 1;
const MAX_ACTIVE_NOTIFICATIONS = 50;
/** The window that owns chat sessions (src-tauri/src/lib.rs). */
const MAIN_WINDOW_LABEL = "main";
const activeNotifications = new Map<number, { key: string; onClick?: () => void; over?: () => boolean }>();
let followingChats = false;

/** Takes the notices of a chat off the screen (Linux; elsewhere the system
 *  keeps them): there is a newer one, or nothing left to answer. */
function withdraw(match: (item: { key: string; over?: () => boolean }) => boolean): void {
  const ids = [...activeNotifications].filter(([, item]) => item.key !== "" && match(item)).map(([id]) => id);
  if (ids.length === 0) return;
  for (const id of ids) activeNotifications.delete(id);
  void removeActive(ids.map((id) => ({ id }))).catch(() => {});
}

/** From the first notice that can end by itself. */
function followChats(): void {
  if (followingChats) return;
  followingChats = true;
  useChatStore.subscribe((state, before) => {
    if ((state.bySession === before.bySession && state.unseen === before.unseen) || activeNotifications.size === 0) return;
    withdraw(({ key, over }) => {
      // Opened and read; a request stays until it has its answer.
      if (before.unseen[key] && !state.unseen[key] && !waitsForUser(key)) return true;
      return state.bySession[key] !== before.bySession[key] && over?.() === true;
    });
  });
}
/**
 * Format a notification body: strip Markdown markup (code blocks, bold/italic,
 * backticks), collapse extra whitespace and truncate to the given length, so it
 * reads cleanly in a desktop toast. Returns the fallback when nothing is left
 * after cleaning (e.g. the body was just a code block), to avoid an empty toast.
 *
 * The limit counts user-perceived characters, not UTF-16 units: a cut
 * through an emoji leaves a lone surrogate, which the native side's JSON
 * parser rejects, and the whole notice is dropped.
 */
export function formatNotificationBody(text: string, maxLength = 160, fallback = ""): string {
  if (!text) return fallback;
  const clean = text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return truncateChars(clean, maxLength) || fallback;
}

/** Cut `text` after `max` characters, adding `...` when anything was cut. */
function truncateChars(text: string, max: number): string {
  let out = "";
  let count = 0;
  for (const char of characters(text)) {
    if (count === max) return `${out}...`;
    out += char;
    count += 1;
  }
  return out;
}

/** Graphemes, so flags and ZWJ emoji stay whole; code points where
 *  Intl.Segmenter is missing (older WebKitGTK), which still never split a
 *  surrogate pair. Lazy: a long reply is not segmented in full for a preview. */
function* characters(text: string): Generator<string> {
  if (typeof Intl.Segmenter !== "function") {
    yield* text;
    return;
  }
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) {
    yield segment;
  }
}

/**
 * Make sure the global desktop notification click listener is installed
 * (desktop onAction).
 *
 * Only the main window listens. Every webview runs bootstrap (the companion
 * overlay loads the same page), and the plugin hands each click to every
 * listener: a listener in the overlay would pull it to the front and race
 * the main window for focus on every click.
 */
export function initNotificationActions(): void {
  if (actionListenerInstalled || isWeb) return;
  if (currentWindowLabel() !== MAIN_WINDOW_LABEL) return;
  actionListenerInstalled = true;
  void onAction((event) => {
    const id = event.notification?.id;
    const item = typeof id === "number" ? activeNotifications.get(id) : undefined;
    if (item?.onClick) {
      activeNotifications.delete(id as number);
      item.onClick();
    } else {
      // Posted before this launch, or evicted from the map: still bring the
      // app forward, there is just no session to route to.
      void focusAppWindow();
    }
  }).catch(() => {
    // No notification plugin here; the next send tries to register again.
    actionListenerInstalled = false;
  });
}

function currentWindowLabel(): string | null {
  try {
    return getCurrentWindow().label;
  } catch {
    return null;
  }
}

/** Alias export, called by bootstrap.tsx during app startup. */
export const initializeNotifications = initNotificationActions;

/**
 * Read the current notification settings (latest from local/IPC first).
 */
export async function getNotificationPreferences(): Promise<{
  enabled: boolean;
  soundEnabled: boolean;
  onCompletion: boolean;
  onQuestion: boolean;
  onInterrupted: boolean;
  onError: boolean;
  unfocusedOnly: boolean;
}> {
  if (cachedSettings === null) {
    try {
      cachedSettings = await ipc.getAppSettings();
    } catch {
      // Leave the cache unset: a failed read must not pin the defaults as
      // authoritative — the next event retries the IPC instead.
      return {
        enabled: true,
        soundEnabled: false,
        onCompletion: true,
        onQuestion: true,
        onInterrupted: true,
        onError: true,
        unfocusedOnly: true,
      };
    }
  }
  return {
    enabled: cachedSettings.notificationsEnabled ?? true,
    soundEnabled: cachedSettings.notificationSoundEnabled ?? false,
    onCompletion: cachedSettings.notifyOnCompletion ?? true,
    onQuestion: cachedSettings.notifyOnQuestion ?? true,
    onInterrupted: cachedSettings.notifyOnInterrupted ?? true,
    onError: cachedSettings.notifyOnError ?? true,
    unfocusedOnly: cachedSettings.notifyWhenUnfocusedOnly ?? true,
  };
}

/**
 * Update the local cache when settings change.
 */
export function updateCachedNotificationPreferences(patch: Partial<AppSettings>): void {
  cachedSettings = { ...(cachedSettings ?? {}), ...patch };
}

/**
 * Check and request the system notification permission.
 */
export async function ensureNotificationPermission(): Promise<boolean> {
  if (typeof window === "undefined") return false;

  // 1. Web mode
  if (isWeb) {
    if (!("Notification" in window)) return false;
    if (window.Notification.permission === "granted") return true;
    if (window.Notification.permission === "denied") return false;
    try {
      const res = await window.Notification.requestPermission();
      return res === "granted";
    } catch {
      return false;
    }
  }

  // 2. Desktop mode: use the Tauri Notification plugin
  try {
    const granted = await isPermissionGranted();
    if (granted) return true;
    const res = await requestPermission();
    return res === "granted";
  } catch (err) {
    // Fall back to the Web API
    if ("Notification" in window) {
      try {
        const res = await window.Notification.requestPermission();
        return res === "granted";
      } catch {}
    }
    return false;
  }
}

/**
 * Restore the Thock window, bring it to the front and focus it.
 */
export async function focusAppWindow(): Promise<void> {
  if (isWeb) {
    try {
      window.focus();
    } catch {}
    return;
  }
  try {
    const win = getCurrentWindow();
    await win.unminimize();
    await win.setFocus();
  } catch {
    try {
      window.focus();
    } catch {}
  }
}

/**
 * Whether a given session is in the background or unfocused in the current UI.
 * Returns false when the user is in the foreground looking at that session (no
 * need to interrupt with a popup); true otherwise (send a system notification).
 */
export async function isSessionUnfocused(key: string): Promise<boolean> {
  // 1. Document hidden or unfocused (e.g. the user switched to another app)
  if (typeof document !== "undefined") {
    if (document.hidden || !document.hasFocus()) return true;
  }

  // 2. On desktop: has the native window lost focus
  if (!isWeb) {
    try {
      const focused = await getCurrentWindow().isFocused();
      if (!focused) return true;
    } catch {}
  }

  // 3. Is the session visible in a split pane
  const splitRoot = useSplitStore.getState().root;
  if (splitRoot) {
    const isVisibleInSplit = listPanes(splitRoot).some((pane) => pane.activeKey === key);
    if (isVisibleInSplit) return false;
  }

  // 4. Is the active tab this session
  const active = useChatStore.getState().active;
  const activeKey = active
    ? sessionKey(active.engine, active.sessionId, active.workspacePath)
    : null;
  if (key !== activeKey) return true;

  return false;
}

/**
 * Resolve the display title for a session key, same rule as the tab strip
 * (use-chat-tabs.ts): indexed but untitled shows "Untitled session", not yet
 * indexed shows "New chat".
 * A first turn settles before rescanSessions has indexed the chat, so the
 * fallback is the tab's own "new chat" label, not a fragment of the id.
 */
export function getSessionDisplayTitle(key: string): string {
  const { sessions, openTabs } = useChatStore.getState();
  const tab = openTabs.find((t) => sessionKey(t.engine, t.sessionId, t.workspacePath) === key);
  const meta = tab
    ? tab.sessionId
      ? sessions.find((s) => s.engine === tab.engine && s.sessionId === tab.sessionId)
      : undefined
    : sessions.find((s) => sessionKey(s.engine, s.sessionId, s.workspacePath) === key);
  return meta ? sessionTitle(meta, i18n.t("chat.untitledSession")) : i18n.t("chat.newChat");
}

/**
 * Navigate to the session after a click outside the window: a notification or
 * the companion (the caller focuses the window).
 */
export function navigateToSession(key: string): void {
  const state = useChatStore.getState();
  const tab = state.openTabs.find(
    (t) => sessionKey(t.engine, t.sessionId, t.workspacePath) === key,
  );
  const session = tab
    ? undefined
    : state.sessions.find((s) => sessionKey(s.engine, s.sessionId, s.workspacePath) === key);
  // Gone (e.g. deleted since): leave whatever the user has open alone.
  if (!tab && !session) return;

  // A file, diff, browser or plugin page in the center would keep covering
  // the session; clear it first, as the tab strip and the sidebar do.
  dismissCenterSurfaces();

  // 1. Tab already open: same entry as the tab strip. A pending tab has no session id yet
  //    (its first turn failed early); selectSession would add a second tab.
  if (tab) {
    state.focusTab(tab.engine, tab.sessionId, tab.workspacePath);
    return;
  }

  // 2. Tab closed: reopen from the session list
  if (session) void state.selectSession(session.engine, session.sessionId, session.workspacePath);
}

export interface SendSystemNotificationOptions {
  title: string;
  body?: string;
  tag?: string;
  sessionKey?: string;
  onClick?: () => void;
  /** Asked when its chat changes: true when the notice has nothing more to say. */
  over?: () => boolean;
}

/**
 * Low-level cross-platform system notification send.
 */
export async function sendOSNotification(options: SendSystemNotificationOptions): Promise<boolean> {
  const prefs = await getNotificationPreferences();
  if (!prefs.enabled) return false;

  const granted = await ensureNotificationPermission();
  if (!granted) return false;

  initNotificationActions();
  const tag = options.tag || (options.sessionKey ? `session-${options.sessionKey}` : undefined);

  const notifId = (nextNotificationId++ & 0x7fffffff) || 1;
  const handleClick = () => {
    void focusAppWindow();
    if (options.onClick) {
      options.onClick();
    } else if (options.sessionKey) {
      navigateToSession(options.sessionKey);
    }
  };

  // 1. Web browser mode uses the standard Notification object; clicks go
  //    through its own onclick
  if (isWeb) {
    if (typeof window !== "undefined" && "Notification" in window) {
      try {
        const n = new window.Notification(options.title, {
          body: options.body,
          tag,
        });
        n.onclick = (e) => {
          e.preventDefault();
          handleClick();
        };
        if (prefs.soundEnabled) playNoticeSound(readUiPrefs().notifySound);
        return true;
      } catch {}
    }
    return false;
  }

  // 2. Desktop mode (Tauri): clicks come back here by id through onAction
  if (activeNotifications.size >= MAX_ACTIVE_NOTIFICATIONS) {
    const oldestKey = activeNotifications.keys().next().value;
    if (oldestKey !== undefined) activeNotifications.delete(oldestKey);
  }
  // One notice per chat: the last says how things are.
  if (options.sessionKey) withdraw((item) => item.key === options.sessionKey);
  if (options.over) followChats();
  activeNotifications.set(notifId, { key: options.sessionKey ?? "", onClick: handleClick, over: options.over });
  try {
    // Post through the plugin's command, not its `sendNotification`: that
    // helper returns void and leaves its own invoke uncaught, so a failed
    // post could neither be reported nor kept off the global crash screen.
    // There is no second channel to fall back to — inside Tauri the web
    // `Notification` is the plugin's shim around this same command. `true`
    // means the plugin accepted the post (permission, arguments, IPC); it
    // shows the toast on a background task whose failure is not reported.
    await invoke("plugin:notification|notify", {
      options: {
        id: notifId,
        title: options.title,
        body: options.body,
        extra: options.sessionKey ? { sessionKey: options.sessionKey } : undefined,
      },
    });
    if (prefs.soundEnabled) playNoticeSound(readUiPrefs().notifySound);
    return true;
  } catch (error) {
    activeNotifications.delete(notifId);
    console.warn("[notifications] failed to post a desktop notification:", error);
    return false;
  }
}

const waitsForUser = (key: string) => hasPendingUserInput(useChatStore.getState().bySession[key]?.messages ?? []);

type NoticeSwitch = "onCompletion" | "onQuestion" | "onInterrupted" | "onError";

interface SessionNotice {
  /** What happened, first in the title: a long chat name is cut, this is not. */
  event: string;
  body: string;
  tag: string;
  /** No longer true; by default, once the chat waits for nothing. */
  over?: () => boolean;
}

/**
 * Shared path of every session notice: honour the master switch, the
 * notice's own switch and "only notify when in background or inactive", title it after the session,
 * post it. Resolves to whether it was posted and never rejects — engine
 * events fire these without awaiting, and an escaped rejection would open the
 * global crash screen.
 */
async function postSessionNotice(
  key: string,
  gate: NoticeSwitch,
  compose: () => SessionNotice,
): Promise<boolean> {
  try {
    const prefs = await getNotificationPreferences();
    if (!prefs.enabled || !prefs[gate]) return false;
    // At night nothing rings: the chat keeps its mark in the sidebar.
    if (inQuietHours(readUiPrefs().notifyQuietHours, new Date())) return false;
    if (prefs.unfocusedOnly && !(await isSessionUnfocused(key))) return false;
    const { event, body, tag, over } = compose();
    return await sendOSNotification({
      title: `${event} · ${getSessionDisplayTitle(key)}`,
      body,
      sessionKey: key,
      tag,
      over: over ?? (gate === "onQuestion" ? () => !waitsForUser(key) : () => useChatStore.getState().bySession[key]?.streaming === true),
    });
  } catch (error) {
    console.warn("[notifications] failed to raise a session notice:", error);
    return false;
  }
}

/** An agent asks through one of Kitsubi's tools: its card is not one of the chat's
 *  own, so `over` says when it is gone. */
export async function notifyAgentRequest(key: string, request: AgentRequest, over: () => boolean): Promise<void> {
  await postSessionNotice(key, "onQuestion", () => ({
    event: i18n.t("chat.notifyPermissionTitle"),
    body: formatNotificationBody(wordsOf(request, (name, values) => i18n.t(name, values)).ask, 160),
    tag: `agent-request-${key}`,
    over,
  }));
}

/** The latest question / grant / plan notice per session, resolving to
 *  whether it was posted. The completed notice of the same turn reads and
 *  clears it; every new card overwrites it, so it never outlives its turn.
 *  Whether the card may stand in for the completed notice is the caller's
 *  `awaitsUser` (turn-notice.ts): a grant card only when the turn ended on it. */
const cardNotices = new Map<string, Promise<boolean>>();

function trackCardNotice(key: string, posted: Promise<boolean>): Promise<void> {
  remindLater(key);
  cardNotices.set(key, posted);
  return posted.then(() => {});
}

/**
 * Notify when a turn completes. `awaitsUser`: the turn ended on a question, a plan
 * awaiting review or a grant card. When that card's own notice reached the
 * user, it is the thing to act on and a "completed" notice on top would be
 * noise; when it did not (its switch is off, or the user was watching then),
 * this notice is the only one the turn gets.
 */
export async function notifyTurnComplete(
  key: string,
  summary?: string,
  awaitsUser = false,
  lastedMs?: number,
): Promise<void> {
  // Read and clear synchronously: the card notice may still be in flight
  // (same event batch), and a slow completion must not clear the next turn's.
  const cardNotice = cardNotices.get(key);
  cardNotices.delete(key);
  if (awaitsUser && cardNotice && (await cardNotice)) return;
  // Quick replies can be left out; a turn that waits for the user never is.
  if (!awaitsUser && lastedMs !== undefined && lastedMs < readUiPrefs().notifyMinSeconds * 1000) return;
  await postSessionNotice(key, "onCompletion", () => {
    const fallback = i18n.t("chat.notifyTurnCompleteBodyFallback");
    // A reply that ends by asking is a question, wherever it is written.
    const asked = closingQuestion(summary ?? "");
    if (asked) return { event: i18n.t("chat.notifyQuestionTitle"), body: formatNotificationBody(asked, 160, fallback), tag: `turn-complete-${key}` };
    return {
      event: i18n.t("chat.notifyTurnCompleteTitle"),
      // A summary that is only a code block cleans to "" — fall back to the
      // generic body instead of posting an empty toast.
      body: formatNotificationBody(summary?.trim() || fallback, 160, fallback),
      tag: `turn-complete-${key}`,
    };
  });
}

/**
 * Notify when a turn is interrupted by an API error or a dropped connection.
 * Only the "session interrupted" switch counts: when the user turns it off,
 * this does not fall back to the "turn error" notice.
 */
export async function notifyInterrupted(key: string, reason?: string): Promise<void> {
  await postSessionNotice(key, "onInterrupted", () => {
    const fallback = i18n.t("chat.notifyInterruptedBody");
    return {
      event: i18n.t("chat.notifyInterruptedTitle"),
      body: formatNotificationBody(reason?.trim() || fallback, 160, fallback),
      tag: `interrupted-${key}`,
    };
  });
}

/**
 * Notify when a turn fails.
 */
export async function notifyTurnError(key: string, errorText?: string): Promise<void> {
  await postSessionNotice(key, "onError", () => {
    const fallback = i18n.t("chat.notifyErrorBodyFallback");
    return {
      event: i18n.t("chat.notifyErrorTitle"),
      body: formatNotificationBody(errorText?.trim() || fallback, 160, fallback),
      tag: `error-${key}`,
    };
  });
}

const REMIND_TAG = "reminder";
const reminders = new Map<string, ReturnType<typeof setTimeout>>();

/** Say it once more if the request is still open after the chosen minutes.
 *  A newer request of the same chat takes the place of the older one. */
function remindLater(key: string): void {
  clearTimeout(reminders.get(key));
  reminders.delete(key);
  const minutes = readUiPrefs().notifyAgainAfter;
  if (minutes === 0) return;
  reminders.set(
    key,
    setTimeout(() => {
      reminders.delete(key);
      if (!waitsForUser(key)) return;
      void postSessionNotice(key, "onQuestion", () => ({
        event: i18n.t("chat.notifyReminderTitle"),
        body: i18n.t("chat.notifyReminderBody", { count: minutes }),
        tag: `${REMIND_TAG}-${key}`,
      }));
    }, minutes * 60_000),
  );
}

const LIMITS_KEY = "thock.notifiedLimits:v1";

const readAnnounced = (): AnnouncedLimits =>
  readStoredJson<AnnouncedLimits>(LIMITS_KEY, (value) =>
    value && typeof value === "object" && !Array.isArray(value) ? (value as AnnouncedLimits) : null,
  ) ?? {};

/** Notify when a plan limit passes 80 and then 95 per cent, each once until
 *  the window resets. It is about the account, not about one chat. */
export async function notifyLimits(payload: RateLimitsPayload): Promise<void> {
  try {
    if (!readUiPrefs().notifyLimits) return;
    const due = limitsToAnnounce(payload, readAnnounced(), Date.now());
    const t = (key: string, options?: Record<string, unknown>): string => i18n.t(key, options);
    if (due.length === 0) return;
    const prefs = await getNotificationPreferences();
    if (!prefs.enabled || inQuietHours(readUiPrefs().notifyQuietHours, new Date())) return;
    // The figure is already on screen for someone looking at the app.
    if (prefs.unfocusedOnly && document.hasFocus()) return;
    for (const { window, step } of due) {
      const key = `${payload.engine}/${window.id}`;
      // Noted before posting: two events may arrive together.
      const announced = readAnnounced();
      if (limitsToAnnounce({ ...payload, windows: [window] }, announced, Date.now()).length === 0) continue;
      writeStored(LIMITS_KEY, JSON.stringify({ ...announced, [key]: { resetsAt: window.resetsAt, step } }));
      await sendOSNotification({
        title: i18n.t("chat.notifyLimitTitle", {
          engine: CLI_DISPLAY_NAMES[payload.engine] ?? payload.engine,
          percent: Math.round(window.usedPercent ?? step),
        }),
        body: [
          windowLabel(window.id, t),
          formatResetTime(window.resetsAt, Date.now(), i18n.language, t),
        ]
          .filter(Boolean)
          .join(" · "),
        tag: `limit-${key}`,
      });
    }
  } catch (error) {
    console.warn("[notifications] failed to raise a plan-limit notice:", error);
  }
}

/** The "try it" of Settings: as a real one, whatever the hour or the focus. */
export function sendTestNotification(): Promise<boolean> {
  return sendOSNotification({
    title: i18n.t("chat.notifyTestTitle"),
    body: i18n.t("chat.notifyTestBody"),
    tag: "test",
  });
}

/**
 * Notify when the model asks a question (Ask question / waiting for user input).
 */
export function notifyQuestion(key: string, questionText: string, choices: readonly string[] = []): Promise<void> {
  return trackCardNotice(key, postSessionNotice(key, "onQuestion", () => ({
    event: i18n.t("chat.notifyQuestionTitle"),
    // With the choices, so one can think of the answer before opening it.
    body: [formatNotificationBody(questionText, 160), formatNotificationBody(choices.join(" · "), 120)].filter(Boolean).join("\n"),
    tag: `question-${key}`,
  })));
}

/**
 * Notify when a plan awaits review.
 */
export function notifyPlanReview(key: string, planTitle?: string): Promise<void> {
  return trackCardNotice(key, postSessionNotice(key, "onQuestion", () => {
    const fallback = i18n.t("chat.notifyPlanReviewBodyFallback");
    return {
      event: i18n.t("chat.notifyPlanReviewTitle"),
      body: formatNotificationBody(planTitle || fallback, 160, fallback),
      tag: `plan-review-${key}`,
    };
  }));
}

/**
 * Notify when a permission request awaits confirmation. `path` is the denied directory; a denial that
 * names none (e.g. a blocked command) is described by `detail`, the CLI's own
 * message or the tool name, instead of an empty "access to directory".
 */
export function notifyPermissionRequest(
  key: string,
  path: string,
  detail = "",
): Promise<void> {
  return trackCardNotice(key, postSessionNotice(key, "onQuestion", () => {
    const fallback = i18n.t("chat.notifyPermissionBodyFallback");
    const text = path
      ? i18n.t("chat.notifyPermissionBody", { path })
      : detail.trim() || fallback;
    return {
      event: i18n.t("chat.notifyPermissionTitle"),
      body: formatNotificationBody(text, 160, fallback),
      tag: `permission-${key}`,
    };
  }));
}
