import i18n from "@thock/i18n";
import { commandRegistry } from "@thock/ipc/registry";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
import { useShortcutsStore } from "@thock/workbench/features/shortcuts/store";
import { useReleaseNotesTabStore } from "@thock/workbench/features/update/notes-tab";

/**
 * Builtin palette commands, registered through commandRegistry.
 * Module-scope side effect, imported once
 * by CommandPalette; the registry's upsert semantics make HMR re-runs
 * harmless.
 *
 * Keywords are comma-separated i18n strings so aliases translate with the UI
 * language (e.g. an English UI still matches "shezhi" for 打开设置).
 */

/** Comma-separated i18n keyword list → lazy matcher array. Shared by the
 * builtin registrations below and ChatPage's layout-toggle commands. */
export const keywords = (key: string) => () =>
  i18n
    .t(key)
    .split(",")
    .map((word) => word.trim())
    .filter(Boolean);

commandRegistry.register({
  id: "builtin:openSettings",
  title: () => i18n.t("commands.openSettings"),
  keywords: keywords("commands.openSettingsKeywords"),
  run: () => {
    window.location.hash = "#/settings";
  },
});

commandRegistry.register({
  id: "builtin:openReleaseNotes",
  title: () => i18n.t("commands.openReleaseNotes"),
  keywords: keywords("commands.openReleaseNotesKeywords"),
  // 更新说明是聊天路由上的中心页签：先离开设置浮层，再让其他中心面让位
  // ，否则页签高亮与画面不一致（见 center-surfaces.ts）。
  run: () => {
    window.location.hash = "#/";
    dismissCenterSurfaces();
    useReleaseNotesTabStore.getState().openTab();
  },
});
commandRegistry.register({
  id: "builtin:openShortcutsGuide",
  title: () => i18n.t("commands.openShortcutsGuide"),
  keywords: keywords("commands.openShortcutsGuideKeywords"),
  run: () => {
    useShortcutsStore.getState().setGuideOpen(true);
  },
});
