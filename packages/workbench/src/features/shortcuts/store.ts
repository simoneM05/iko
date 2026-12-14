import { create } from "zustand";
import { ipc } from "@thock/ipc";
import type { ShortcutSettingKey } from "./actions";

/**
 * Runtime mirror of the shortcut settings: the dispatcher reads it synchronously on the keydown hot path
 * and can't await getAppSettings on every keypress. Starts as an empty object → resolveShortcut
 * falls back to the default bindings, then hot-updates once settings load.
 */

interface ShortcutsState {
  values: Partial<Record<ShortcutSettingKey, string | null>>;
  reload: () => Promise<void>;
  /** Open state of the shortcut guide dialog (triggered by the command palette's builtin:openShortcutsGuide). */
  guideOpen: boolean;
  setGuideOpen: (open: boolean) => void;
}

export const useShortcutsStore = create<ShortcutsState>((set) => ({
  values: {},
  guideOpen: false,
  setGuideOpen: (open) => set({ guideOpen: open }),
  reload: async () => {
    const settings = await ipc.getAppSettings();
    set({
      values: {
        newSessionShortcut: settings.newSessionShortcut,
        interruptShortcut: settings.interruptShortcut,
        commandPaletteShortcut: settings.commandPaletteShortcut,
        sidebarSearchShortcut: settings.sidebarSearchShortcut,
        chatSearchShortcut: settings.chatSearchShortcut,
        toggleTerminalShortcut: settings.toggleTerminalShortcut,
        toggleSidebarShortcut: settings.toggleSidebarShortcut,
        toggleSidePanelShortcut: settings.toggleSidePanelShortcut,
        saveFileShortcut: settings.saveFileShortcut,
        openSettingsShortcut: settings.openSettingsShortcut,
        increaseUiScaleShortcut: settings.increaseUiScaleShortcut,
        decreaseUiScaleShortcut: settings.decreaseUiScaleShortcut,
        resetUiScaleShortcut: settings.resetUiScaleShortcut,
      },
    });
  },
}));
