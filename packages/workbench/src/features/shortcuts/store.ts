import { create } from "zustand";
import { ipc } from "@thock/ipc";
import { shortcutActions, type ShortcutSettingKey } from "./actions";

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
    // Every action in the table, so a new row (or a forgotten one, like
    // closeTab once was) can never be skipped here.
    const values: ShortcutsState["values"] = {};
    for (const action of shortcutActions) values[action.setting] = settings[action.setting];
    set({ values });
  },
}));
