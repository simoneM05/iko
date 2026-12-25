import { ipc, type AppSettings } from "@thock/ipc";
import { isWeb, pickFile, pickSavePath } from "@thock/ipc/platform";
import { changeZoom, readZoomPct, ZOOM_MAX, ZOOM_MIN } from "@thock/ipc/zoom";
import i18n, { LANGUAGE_STORAGE_KEY, normalizeLanguagePreference, resolveLanguage } from "@thock/i18n";
import { normalizeUiPrefs, readUiPrefs, UI_PREFS_DEFAULTS, writeUiPrefs, type UiPrefs } from "@thock/ui/kit/ui-prefs";
import { applyAppearance } from "@thock/themes/theme";
import { applyFontPreferences, CUSTOM_FONT_VALUE } from "@thock/workbench/features/settings/font";
import {
  normalizeWindowOpacity,
  setWindowChromePreference,
  wantsTransparency,
} from "@thock/workbench/features/settings/window-chrome";
import { shortcutActions } from "@thock/workbench/features/shortcuts/actions";
import {
  applyChatColumnWidth,
  CHAT_COLUMN_DEFAULT,
  CHAT_COLUMN_PRESETS,
  readChatColumnWidth,
} from "@thock/chat/features/chat/chat-column";
import { setPromptHistoryEnabled } from "@thock/chat/features/chat/prompt-history";
import { useChatStore } from "@thock/chat/features/chat/store";
import { updateCachedNotificationPreferences } from "@thock/chat/features/chat/notifications";
import { hydrateGithubAvatarPreference } from "@thock/chat/features/chat/github-avatar-preference";
import { hydrateFileTreePreferences } from "@thock/files/features/files/tree-preferences";

/**
 * Take the choices of Settings to another computer, or put them all back.
 * Only what is listed here travels: no key, token, address, path, project or
 * chat. A new field of AppSettings stays home until someone adds it.
 */

const PORTABLE = [
  "theme",
  "themeDark",
  "themeLight",
  "replyFont",
  "titlebar",
  "windowTransparency",
  "windowOpacity",
  "language",
  "sidebarThreadLimit",
  "fontFamily",
  "codeFontFamily",
  "uiFontSize",
  "contentFontSize",
  "codeFontSize",
  "uiFontWeight",
  "composerSendShortcut",
  "thinkingAutoCollapse",
  "chatWideLayout",
  "fileTreeHideIgnored",
  "githubAvatars",
  "notificationsEnabled",
  "notificationSoundEnabled",
  "notifyOnCompletion",
  "notifyOnQuestion",
  "notifyOnInterrupted",
  "notifyOnError",
  "notifyWhenUnfocusedOnly",
  "monthlyBudgetUsd",
] as const satisfies readonly (keyof AppSettings)[];

/** Put back by a reset, but a file never carries it: a path of this computer. */
const LOCAL = ["terminalShellPath"] as const satisfies readonly (keyof AppSettings)[];

const portableKeys = (): (keyof AppSettings)[] => [...PORTABLE, ...shortcutActions.map((action) => action.setting)];

const FORMAT = "iko-settings";
const VERSION = 1;

export interface SettingsFile {
  format: typeof FORMAT;
  version: number;
  settings: Partial<AppSettings>;
  interface: UiPrefs;
  zoom: number;
  chatWidth: number;
}

export function settingsFileOf(settings: AppSettings): SettingsFile {
  const picked: Record<string, unknown> = {};
  for (const key of portableKeys()) {
    const value = settings[key];
    // A font loaded from a file is not on the other computer.
    if (value === undefined || value === CUSTOM_FONT_VALUE) continue;
    picked[key] = value;
  }
  return {
    format: FORMAT,
    version: VERSION,
    settings: picked,
    interface: readUiPrefs(),
    zoom: readZoomPct(),
    chatWidth: readChatColumnWidth(),
  };
}

/** Read a file from outside: only known keys, each of the kind this build
 *  expects. Throws "settings_file" when it is not one of ours. */
export function parseSettingsFile(text: string, current: AppSettings): SettingsFile {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error("settings_file");
  }
  if (!raw || typeof raw !== "object" || raw.format !== FORMAT || raw.version !== VERSION) {
    throw new Error("settings_file");
  }
  const from = (raw.settings && typeof raw.settings === "object" ? raw.settings : {}) as Record<string, unknown>;
  const settings: Record<string, unknown> = {};
  for (const key of portableKeys()) {
    const value = from[key];
    if (value === undefined || (value !== null && typeof value === "object")) continue;
    const now = current[key];
    if (value !== null && now !== null && now !== undefined && typeof value !== typeof now) continue;
    // Null only where null is a value: an unbound shortcut, an unset switch.
    if (value === null && now !== null && typeof now !== "undefined" && !isNullable(key)) continue;
    settings[key] = value;
  }
  const zoom = Number(raw.zoom);
  const width = CHAT_COLUMN_PRESETS.find((preset) => preset === raw.chatWidth);
  return {
    format: FORMAT,
    version: VERSION,
    settings,
    interface: normalizeUiPrefs(raw.interface),
    zoom: Number.isFinite(zoom) && zoom >= ZOOM_MIN && zoom <= ZOOM_MAX ? zoom : 100,
    chatWidth: width ?? CHAT_COLUMN_DEFAULT,
  };
}

const NULLABLE: readonly string[] = [
  "thinkingAutoCollapse",
  "chatWideLayout",
  "fileTreeHideIgnored",
  "githubAvatars",
  "monthlyBudgetUsd",
];
const isNullable = (key: string) =>
  key.startsWith("notif") || NULLABLE.includes(key) || (key.endsWith("Shortcut") && key !== "composerSendShortcut");

/** "saved" | "downloaded", or null when the user closed the dialog. */
export async function exportSettings(title: string): Promise<string | null> {
  const text = JSON.stringify(settingsFileOf(await ipc.getAppSettings()), null, 2);
  const name = "iko-settings.json";
  if (!isWeb) {
    const path = await pickSavePath(title, name);
    if (!path) return null;
    await ipc.writeFile(path, text);
    return "saved";
  }
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "downloaded";
}

/** False when the user closed the dialog. */
export async function importSettings(title: string): Promise<boolean> {
  const path = await pickFile(title, [{ name: "JSON", extensions: ["json"] }]);
  if (!path) return false;
  const file = await ipc.readFile(path);
  const latest = await ipc.getAppSettings();
  const next = parseSettingsFile(file.text ?? "", latest);
  await ipc.updateAppSettings({ ...latest, ...next.settings });
  writeUiPrefs(next.interface);
  changeZoom(next.zoom);
  applyChatColumnWidth(next.chatWidth);
  await showStoredSettings();
  return true;
}

/** Every choice of Settings back to its default. A field left out of a save
 *  takes the backend's own default, so there is no second list to keep. */
export async function resetSettings(): Promise<void> {
  const next: Partial<AppSettings> = { ...(await ipc.getAppSettings()) };
  for (const key of [...portableKeys(), ...LOCAL]) delete next[key];
  await ipc.updateAppSettings(next as AppSettings);
  writeUiPrefs(UI_PREFS_DEFAULTS);
  changeZoom(100);
  applyChatColumnWidth(CHAT_COLUMN_DEFAULT);
  setPromptHistoryEnabled(true);
  // Not in a file on purpose: how free the agents are is decided here, by hand.
  useChatStore.getState().setPermission("auto");
  await showStoredSettings();
}

/** What the open window took from the old values is taken again. */
async function showStoredSettings(): Promise<void> {
  const settings = await ipc.getAppSettings();
  applyAppearance(settings);
  applyFontPreferences(settings);
  setWindowChromePreference({
    wanted: wantsTransparency(settings),
    opacity: normalizeWindowOpacity(settings.windowOpacity),
  });
  const language = normalizeLanguagePreference(settings.language);
  localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  void i18n.changeLanguage(resolveLanguage(language));
  const chat = useChatStore.getState();
  chat.setThreadLimit(settings.sidebarThreadLimit);
  chat.setSendShortcut(settings.composerSendShortcut);
  chat.setThinkingAutoCollapse(settings.thinkingAutoCollapse ?? true);
  chat.setWideLayout(settings.chatWideLayout ?? false);
  updateCachedNotificationPreferences(settings);
  await Promise.all([hydrateFileTreePreferences(), hydrateGithubAvatarPreference()]);
}
