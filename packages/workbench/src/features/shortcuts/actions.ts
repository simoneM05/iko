import type { AppSettings } from "@thock/ipc";
import { isMacPlatform } from "./shortcuts";

/**
 * Single source of truth for shortcut metadata: action id ↔ settings field ↔ default binding ↔ i18n label ↔ group.
 * The settings page (ShortcutsSection) and the guide dialog (ShortcutsGuideModal) both read this table;
 * when a new feature lands, adding one row here opens it up for key binding.
 *
 * Actions run in one of two ways:
 * - Component-scoped actions (terminal, sidebar search, save file, etc.): the component registers a callback on mount via
 *   registerShortcutHandler(actionId, handler);
 * - Command actions (commandId): the dispatcher runs the same-named command in commandRegistry directly,
 *   so the command palette and shortcuts share one action definition.
 */

export type ShortcutSettingKey = keyof Pick<
  AppSettings,
  | "newSessionShortcut"
  | "interruptShortcut"
  | "commandPaletteShortcut"
  | "sidebarSearchShortcut"
  | "chatSearchShortcut"
  | "closeTabShortcut"
  | "toggleTerminalShortcut"
  | "toggleSidebarShortcut"
  | "toggleSidePanelShortcut"
  | "newFileShortcut"
  | "saveFileShortcut"
  | "openSettingsShortcut"
  | "increaseUiScaleShortcut"
  | "decreaseUiScaleShortcut"
  | "resetUiScaleShortcut"
  | "toggleChangesShortcut"
  | "nextConversationShortcut"
  | "previousConversationShortcut"
  | "nextTabByPositionShortcut"
  | "previousTabByPositionShortcut"
  | "splitRightShortcut"
  | "moveTabLeftShortcut"
  | "moveTabRightShortcut"
  | "moveTabUpShortcut"
  | "moveTabDownShortcut"
  | "shortcutsGuideShortcut"
>;

export type ShortcutCategory = "sessions" | "app" | "panels" | "editor" | "view";

export interface ShortcutAction {
  id: string;
  setting: ShortcutSettingKey;
  category: ShortcutCategory;
  /** i18n key（shortcuts.actions.*） */
  labelKey: string;
  /** Default binding on macOS; null = unbound by default */
  defaultMac: string | null;
  /** Default binding off macOS; absent = same as defaultMac */
  defaultOther?: string | null;
  /** commandRegistry command id the dispatcher runs when no component handler exists */
  commandId?: string;
  /** Do not fire while focus is in an editable area (e.g. interrupt's default ctrl+c clashes with copy) */
  editableGuard?: boolean;
  /** Allow repeat while held (zoom actions) */
  allowRepeat?: boolean;
}

export const shortcutActions: ShortcutAction[] = [
  // Session
  {
    id: "newSession",
    setting: "newSessionShortcut",
    category: "sessions",
    labelKey: "shortcuts.actions.newSession",
    defaultMac: "cmd+n",
  },
  {
    id: "interrupt",
    setting: "interruptShortcut",
    category: "sessions",
    labelKey: "shortcuts.actions.interrupt",
    defaultMac: "ctrl+c",
    defaultOther: "ctrl+shift+c",
    editableGuard: true,
  },
  {
    id: "nextConversation",
    setting: "nextConversationShortcut",
    category: "sessions",
    labelKey: "shortcuts.actions.nextConversation",
    defaultMac: "ctrl+tab",
  },
  {
    id: "previousConversation",
    setting: "previousConversationShortcut",
    category: "sessions",
    labelKey: "shortcuts.actions.previousConversation",
    defaultMac: "ctrl+shift+tab",
  },
  // Tabs and panes (#84). The two above walk the active pane's tabs by last
  // use in the new window; these walk them by position, split, and move a tab
  // to the pane on one side. Alt+1…9 (tab N) and Ctrl+1…9 (pane N) are fixed
  // digit families handled by the shell, not rows here.
  {
    id: "nextTabByPosition",
    setting: "nextTabByPositionShortcut",
    category: "sessions",
    labelKey: "shortcuts.actions.nextTabByPosition",
    defaultMac: "ctrl+pagedown",
  },
  {
    id: "previousTabByPosition",
    setting: "previousTabByPositionShortcut",
    category: "sessions",
    labelKey: "shortcuts.actions.previousTabByPosition",
    defaultMac: "ctrl+pageup",
  },
  {
    id: "splitRight",
    setting: "splitRightShortcut",
    category: "panels",
    labelKey: "shortcuts.actions.splitRight",
    defaultMac: "cmd+\\",
  },
  {
    id: "moveTabLeft",
    setting: "moveTabLeftShortcut",
    category: "panels",
    labelKey: "shortcuts.actions.moveTabLeft",
    defaultMac: "cmd+alt+arrowleft",
  },
  {
    id: "moveTabRight",
    setting: "moveTabRightShortcut",
    category: "panels",
    labelKey: "shortcuts.actions.moveTabRight",
    defaultMac: "cmd+alt+arrowright",
  },
  {
    id: "moveTabUp",
    setting: "moveTabUpShortcut",
    category: "panels",
    labelKey: "shortcuts.actions.moveTabUp",
    defaultMac: "cmd+alt+arrowup",
  },
  {
    id: "moveTabDown",
    setting: "moveTabDownShortcut",
    category: "panels",
    labelKey: "shortcuts.actions.moveTabDown",
    defaultMac: "cmd+alt+arrowdown",
  },
  // App
  {
    id: "commandPalette",
    setting: "commandPaletteShortcut",
    category: "app",
    labelKey: "shortcuts.actions.commandPalette",
    defaultMac: "cmd+k",
  },
  {
    id: "sidebarSearch",
    setting: "sidebarSearchShortcut",
    category: "app",
    labelKey: "shortcuts.actions.sidebarSearch",
    defaultMac: "cmd+l",
  },
  {
    id: "chatSearch",
    setting: "chatSearchShortcut",
    category: "app",
    labelKey: "shortcuts.actions.chatSearch",
    defaultMac: "cmd+f",
  },
  {
    id: "closeTab",
    setting: "closeTabShortcut",
    category: "app",
    labelKey: "shortcuts.actions.closeTab",
    defaultMac: "cmd+w",
  },
  {
    id: "openSettings",
    setting: "openSettingsShortcut",
    category: "app",
    labelKey: "shortcuts.actions.openSettings",
    defaultMac: "cmd+,",
    commandId: "builtin:openSettings",
  },
  {
    id: "shortcutsGuide",
    setting: "shortcutsGuideShortcut",
    category: "app",
    labelKey: "shortcuts.actions.shortcutsGuide",
    defaultMac: "cmd+/",
    commandId: "builtin:openShortcutsGuide",
  },
  // Panels
  {
    id: "toggleSidebar",
    setting: "toggleSidebarShortcut",
    category: "panels",
    labelKey: "shortcuts.actions.toggleSidebar",
    defaultMac: "cmd+b",
    commandId: "builtin:toggleSidebar",
  },
  {
    id: "toggleSidePanel",
    setting: "toggleSidePanelShortcut",
    category: "panels",
    labelKey: "shortcuts.actions.toggleSidePanel",
    defaultMac: "cmd+shift+e",
    commandId: "builtin:toggleSidePanel",
  },
  {
    id: "toggleChanges",
    setting: "toggleChangesShortcut",
    category: "panels",
    labelKey: "shortcuts.actions.toggleChanges",
    defaultMac: "cmd+shift+g",
  },
  {
    id: "toggleTerminal",
    setting: "toggleTerminalShortcut",
    category: "panels",
    labelKey: "shortcuts.actions.toggleTerminal",
    defaultMac: "cmd+j",
  },
  // Editor
  {
    id: "newFile",
    setting: "newFileShortcut",
    category: "editor",
    labelKey: "shortcuts.actions.newFile",
    defaultMac: "cmd+shift+n",
    commandId: "builtin:newFile",
  },
  {
    id: "saveFile",
    setting: "saveFileShortcut",
    category: "editor",
    labelKey: "shortcuts.actions.saveFile",
    defaultMac: "cmd+s",
  },
  // View
  {
    id: "zoomIn",
    setting: "increaseUiScaleShortcut",
    category: "view",
    labelKey: "shortcuts.actions.zoomIn",
    defaultMac: "cmd+=",
    allowRepeat: true,
  },
  {
    id: "zoomOut",
    setting: "decreaseUiScaleShortcut",
    category: "view",
    labelKey: "shortcuts.actions.zoomOut",
    defaultMac: "cmd+-",
    allowRepeat: true,
  },
  {
    id: "zoomReset",
    setting: "resetUiScaleShortcut",
    category: "view",
    labelKey: "shortcuts.actions.zoomReset",
    defaultMac: "cmd+0",
  },
];

export function defaultShortcutFor(action: ShortcutAction): string | null {
  if (isMacPlatform()) return action.defaultMac;
  return action.defaultOther !== undefined
    ? action.defaultOther
    : action.defaultMac;
}

/** Effective binding: the settings value wins; when it is null/undefined fall back to the default binding.
 *  "Clear" is written by the settings page as an empty string — an empty string means unbound. */
export function resolveShortcut(
  action: ShortcutAction,
  values: Partial<Record<ShortcutSettingKey, string | null>>,
): string | null {
  const configured = values[action.setting];
  if (configured === "") return null;
  return configured ?? defaultShortcutFor(action);
}
