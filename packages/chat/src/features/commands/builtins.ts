import i18n from "@thock/i18n";
import { commandRegistry } from "@thock/ipc/registry";
import { icons } from "@thock/ui/kit/icons";
import { useFilesStore } from "@thock/files/features/files/store";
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
 * language (e.g. the Italian UI still matches "settings" for "Apri impostazioni").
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
  icon: icons.settings,
  run: () => {
    window.location.hash = "#/settings";
  },
});

commandRegistry.register({
  id: "builtin:openReleaseNotes",
  title: () => i18n.t("commands.openReleaseNotes"),
  keywords: keywords("commands.openReleaseNotesKeywords"),
  icon: icons.restore,
  // Release notes are a center tab on the chat route: leave the settings overlay first, then let the other center surfaces
  // yield, otherwise the tab highlight and the view disagree (see center-surfaces.ts).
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
  icon: icons.palette,
  run: () => {
    useShortcutsStore.getState().setGuideOpen(true);
  },
});

commandRegistry.register({
  id: "builtin:newFile",
  title: () => i18n.t("commands.newFile"),
  keywords: keywords("commands.newFileKeywords"),
  icon: icons.toolCreate,
  run: () => {
    // The settings lie over the tabs.
    window.location.hash = "#/";
    useFilesStore.getState().newSheet();
  },
});
