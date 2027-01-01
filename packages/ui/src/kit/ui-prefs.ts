import { useSyncExternalStore } from "react";

/**
 * Preferences the interface applies by itself: how much chrome surrounds the
 * conversation (Settings › Appearance) and how the app behaves (Settings ›
 * General). Stored in localStorage, nothing sensitive; what the backend or the
 * web client must know lives in AppSettings instead.
 */
export interface UiPrefs {
  /** Keycaps on sidebar controls: always visible, or only on hover/focus. */
  shortcutHints: "always" | "hover";
  /** Composer placeholder lists @ / # hints instead of a plain prompt. */
  composerHints: boolean;
  /** Context gauge in the row under the message box. */
  contextStyle: "lines" | "box" | "bar";
  contextPercent: boolean;
  /** Plan limits panel: one ring at a time, or a row of figures per engine. */
  limitsStyle: "ring" | "numbers";
  /** Model button of the message box. */
  modelLabel: "both" | "icon" | "name";
  /** Height of the conversation rows in the sidebar. */
  sidebarDensity: "compact" | "cozy";
  /** Projects in the sidebar: by last message, or as the user arranged them. */
  projectOrder: "recent" | "manual";
  /** The project whose chats the sidebar lists, by id; "" = all of them. */
  sidebarScope: string;
  /** Days after its last message a chat goes under "show more"; 0 = never. */
  sidebarChatDays: 0 | 7 | 30 | 90;
  /** The sidebar's GitHub panels, open or folded. */
  sidebarPulls: boolean;
  sidebarIssues: boolean;
  /** Clock times; "auto" follows the language. */
  clock: "auto" | "24" | "12";

  /** Tabs of the last session come back at startup. */
  reopenTabs: boolean;
  /** Days without a turn after which a chat is archived; 0 = never. */
  archiveAfterDays: 0 | 30 | 90;
  confirmDelete: boolean;
  /** What a click on a file in the chat opens. */
  openFilesWith: "kitsubi" | "vscode" | "cursor";
  autoSaveFiles: boolean;
  /** Icon in the computer's bar; "ask" until the user has answered. */
  trayIcon: "ask" | "on" | "off";

  /** Engine of a new chat; "" = the last one used. */
  newChatEngine: string;
  /** Unsent text survives a restart. */
  keepDrafts: boolean;
  /** A long paste becomes a sheet instead of text. */
  foldPastedText: boolean;
  /** Commands and files of a reply: one line, or always open. */
  toolRows: "folded" | "open";
  messageTime: boolean;
  messageCost: boolean;
  /** The view follows a reply while it arrives. */
  followReply: boolean;

  /** Turns running at once; 0 = no limit. */
  maxRunning: 0 | 2 | 4 | 8;
  /** Real spend after which a chat asks for no more turns, in dollars; 0 = never. */
  chatSpendCap: 0 | 2 | 5 | 10;
  /** A message sent while the agent works: waits, or stops the turn. */
  whileRunning: "queue" | "interrupt";
  keepAwake: boolean;
  /** A turn stopped by the plan limit starts again when it resets. */
  resumeAtLimit: boolean;
  /** Chats summarise themselves when their memory is nearly full, unless the
   *  chat has its own choice in the context map. */
  autoCompact: boolean;
  /** How full the memory gets before that, in percent. */
  autoCompactAt: 50 | 60 | 70 | 80 | 90;

  notifyLimits: boolean;
  notifySound: "drop" | "bell" | "tap";
  /** Minutes after which an unanswered request is announced again; 0 = never. */
  notifyAgainAfter: 0 | 5 | 15;
  /** Count of waiting chats on the app icon. */
  notifyBadge: boolean;
  /** Seconds a turn must last for its end to be announced; 0 = always. */
  notifyMinSeconds: 0 | 30 | 120;
  notifyQuietHours: "off" | "22-8" | "20-9";
}

export const UI_PREFS_DEFAULTS: UiPrefs = {
  shortcutHints: "hover",
  composerHints: false,
  contextStyle: "lines",
  contextPercent: true,
  limitsStyle: "ring",
  modelLabel: "both",
  sidebarDensity: "cozy",
  projectOrder: "recent",
  sidebarScope: "",
  sidebarChatDays: 0,
  sidebarPulls: false,
  sidebarIssues: false,
  clock: "auto",

  reopenTabs: true,
  archiveAfterDays: 0,
  confirmDelete: true,
  openFilesWith: "kitsubi",
  autoSaveFiles: false,
  trayIcon: "ask",

  newChatEngine: "",
  keepDrafts: true,
  foldPastedText: true,
  toolRows: "folded",
  messageTime: false,
  messageCost: false,
  followReply: true,

  maxRunning: 4,
  chatSpendCap: 0,
  whileRunning: "queue",
  keepAwake: true,
  resumeAtLimit: false,
  autoCompact: false,
  autoCompactAt: 80,

  notifyLimits: true,
  notifySound: "drop",
  notifyAgainAfter: 0,
  notifyBadge: true,
  notifyMinSeconds: 0,
  notifyQuietHours: "off",
};

/** What each key accepts; a switch or free text is checked by type alone. */
const CHOICES: { [K in keyof UiPrefs]?: readonly UiPrefs[K][] } = {
  shortcutHints: ["always", "hover"],
  contextStyle: ["lines", "box", "bar"],
  limitsStyle: ["ring", "numbers"],
  modelLabel: ["both", "icon", "name"],
  sidebarDensity: ["compact", "cozy"],
  projectOrder: ["recent", "manual"],
  sidebarChatDays: [0, 7, 30, 90],
  clock: ["auto", "24", "12"],
  archiveAfterDays: [0, 30, 90],
  openFilesWith: ["kitsubi", "vscode", "cursor"],
  trayIcon: ["ask", "on", "off"],
  toolRows: ["folded", "open"],
  maxRunning: [0, 2, 4, 8],
  chatSpendCap: [0, 2, 5, 10],
  autoCompactAt: [50, 60, 70, 80, 90],
  whileRunning: ["queue", "interrupt"],
  notifySound: ["drop", "bell", "tap"],
  notifyAgainAfter: [0, 5, 15],
  notifyMinSeconds: [0, 30, 120],
  notifyQuietHours: ["off", "22-8", "20-9"],
};

const KEY = "thock.ui.prefs";

/**
 * Keys that were preferences once and are dropped from storage on read.
 * `statusBar` ("essential" | "full" | "hidden", the row under the composer)
 * went in #110: the row is always the essential one now (proxy only when on,
 * context and limits meters only once worth watching), and plan limits live
 * in the top-bar icon.
 * `iconPack` ("lucide" | "phosphor" | "tabler") went too: Thock draws one icon
 * set everywhere.
 * `sidebarGroupBy` ("project" | "engine") went as well: the sidebar lists
 * conversations by project only.
 */
const RETIRED_KEYS = ["statusBar", "iconPack", "sidebarGroupBy"] as const;

/** Stored JSON without the retired keys; null when nothing had to change. */
export function migrateUiPrefs(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (!RETIRED_KEYS.some((key) => key in record)) return null;
    const next = { ...record };
    for (const key of RETIRED_KEYS) delete next[key];
    return JSON.stringify(next);
  } catch {
    return null;
  }
}

const EVENT = "thock:ui-prefs";

let cache: UiPrefs | null = null;

/** A whole set of preferences from untrusted input (storage, an imported
 *  file): unknown keys go, a missing or invalid value takes its default. */
export function normalizeUiPrefs(value: unknown): UiPrefs {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const out: Record<string, unknown> = { ...UI_PREFS_DEFAULTS };
  for (const key of Object.keys(UI_PREFS_DEFAULTS) as (keyof UiPrefs)[]) {
    const next = record[key];
    const choices = CHOICES[key] as readonly unknown[] | undefined;
    if (choices ? choices.includes(next) : typeof next === typeof UI_PREFS_DEFAULTS[key]) out[key] = next;
  }
  return out as unknown as UiPrefs;
}

function parse(raw: string | null): UiPrefs {
  if (!raw) return UI_PREFS_DEFAULTS;
  try {
    return normalizeUiPrefs(JSON.parse(raw));
  } catch {
    return UI_PREFS_DEFAULTS;
  }
}

export function readUiPrefs(): UiPrefs {
  if (cache) return cache;
  try {
    const raw = window.localStorage.getItem(KEY);
    const migrated = migrateUiPrefs(raw);
    if (migrated !== null) {
      try {
        window.localStorage.setItem(KEY, migrated);
      } catch {
        // Storage full or blocked: the old key is ignored by parse anyway.
      }
    }
    cache = parse(migrated ?? raw);
  } catch {
    cache = UI_PREFS_DEFAULTS;
  }
  return cache;
}

/** Root attributes the CSS reads (keycap hints, height of the sidebar rows), so
 *  no component has to subscribe just for that. */
function applyRootAttributes(prefs: UiPrefs): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.kShortcuts = prefs.shortcutHints;
  document.documentElement.dataset.kDensity = prefs.sidebarDensity;
}

export function setUiPref<K extends keyof UiPrefs>(key: K, value: UiPrefs[K]): void {
  writeUiPrefs({ ...readUiPrefs(), [key]: value });
}

/** Replace the whole set (import, reset). */
export function writeUiPrefs(next: UiPrefs): void {
  cache = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the choice still holds for this session.
  }
  applyRootAttributes(next);
  window.dispatchEvent(new Event(EVENT));
}

/** For code outside React (stores, timers). */
export function subscribeUiPrefs(onChange: () => void): () => void {
  return subscribe(onChange);
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    cache = null;
    applyRootAttributes(readUiPrefs());
    onChange();
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useUiPrefs(): UiPrefs {
  return useSyncExternalStore(subscribe, readUiPrefs, () => UI_PREFS_DEFAULTS);
}

/** Test helper: forget the cached value so the next read hits storage. */
export function resetUiPrefsCache(): void {
  cache = null;
}

if (typeof window !== "undefined") applyRootAttributes(readUiPrefs());
