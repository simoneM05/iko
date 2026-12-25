import { ipc } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { writeStored } from "@thock/ipc/storage";
import {
  PERMISSION_PREF_KEY,
  sessionKey,
  type ActiveSession,
} from "./persistence";
import { patchSession, resolveLaunchModel, resolveSessionEffort } from "./stream";
import { readModelEffort, rememberModelEffort } from "./model-efforts";
import { DEFAULT_EFFORT } from "../../../components/application/ai-chat/effort-levels";
import { notifyCliConfigChanged } from "@thock/workbench/features/settings/providers";
import { persistSettings } from "./settings-persist";
import type { ChatStore } from "./types";
import type { StoreGet, StoreSet } from "./context";

/**
 * Preference actions: composer permission, service tiers, per-engine
 * model/effort/provider picks, and the small settings-backed toggles
 * (thread limit, send shortcut, thinking auto-collapse, wide canvas).
 */

export interface PreferenceDeps {
  set: StoreSet;
  get: StoreGet;
  stampActiveTab: (patch: Partial<ActiveSession>) => void;
}

export function createPreferenceActions(
  deps: PreferenceDeps,
): Pick<
  ChatStore,
  | "setPermission"
  | "setOmpServiceTier"
  | "setCodexServiceTier"
  | "setEffort"
  | "setModel"
  | "setProvider"
  | "pinModels"
  | "setThreadLimit"
  | "setSendShortcut"
  | "setThinkingAutoCollapse"
  | "setWideLayout"
> {
  const { set, get, stampActiveTab } = deps;

  /** The model and effort the next message to this engine would use. */
  const inUse = (engine: string) => {
    const { active, bySession, models, efforts } = get();
    const tab = active?.engine === engine ? active : null;
    const session = tab
      ? bySession[sessionKey(engine, tab.sessionId, tab.workspacePath)]
      : undefined;
    return {
      model: resolveLaunchModel(tab, session, models[engine]) ?? "",
      effort: resolveSessionEffort(tab, session, efforts[engine]),
    };
  };

  return {
    setPermission: (permission) => {
      writeStored(PERMISSION_PREF_KEY, permission);
      set({ permission });
    },
    setOmpServiceTier: async (tier) => {
      const settings = await ipc.getAppSettings();
      await ipc.updateAppSettings({ ...settings, ompOpenaiServiceTier: tier });
      set({ ompServiceTier: tier });
    },
    setCodexServiceTier: async (tier) => {
      const settings = await ipc.getAppSettings();
      await ipc.updateAppSettings({ ...settings, codexServiceTier: tier });
      set({ codexServiceTier: tier });
    },
    setEffort: async (engine, effort) => {
      const active = get().active;
      rememberModelEffort(engine, inUse(engine).model, effort);
      if (active?.engine === engine && active.sessionId) {
        const key = sessionKey(engine, active.sessionId, active.workspacePath);
        patchSession(set, key, { activeEffort: effort });
        void ipc.rememberSessionEffort(engine, active.sessionId, effort).catch(() => {});
        return;
      }
      set({ efforts: { ...get().efforts, [engine]: effort } });
      if (active?.engine === engine) stampActiveTab({ effort });
      await persistSettings((settings) => ({
        defaultEfforts: { ...settings.defaultEfforts, [engine]: effort },
      }));
    },
    setModel: async (engine, model) => {
      const active = get().active;
      // The model being left keeps the effort it had, the chosen one brings
      // back its own. A model never used before goes on with the current one.
      const before = inUse(engine);
      const shownEffort = before.effort ?? DEFAULT_EFFORT;
      if (before.model !== model) rememberModelEffort(engine, before.model, shownEffort);
      const known = readModelEffort(engine, model);
      const recalled = known !== undefined && known !== shownEffort ? known : undefined;
      const tab = active?.engine === engine ? active : null;
      if (recalled && tab?.sessionId) {
        patchSession(set, sessionKey(engine, tab.sessionId, tab.workspacePath), { activeEffort: recalled });
        void ipc.rememberSessionEffort(engine, tab.sessionId, recalled).catch(() => {});
      }
      // Empty = "CLI default": clear the tab override so the session falls
      // back to its own history/model default again.
      if (tab) {
        stampActiveTab({
          model: model || undefined,
          ...(recalled && tab.sessionId === null ? { effort: recalled } : {}),
        });
      }
      // Model choice is a property of the CONVERSATION: picking one inside a
      // session must not rewrite the engine-wide default, or a second session
      // of the same CLI would silently switch models with it. Only a pending
      // "new chat" tab (no session yet) edits the default — that tab is where
      // the next conversation's starting choice is made.
      if (!active || active.sessionId === null) {
        const models = { ...get().models };
        if (model) models[engine] = model;
        else delete models[engine];
        set({
          models,
          ...(recalled ? { efforts: { ...get().efforts, [engine]: recalled } } : {}),
        });
        // One write for both: two at once would overwrite each other.
        await persistSettings((settings) => {
          const defaultModels = { ...settings.defaultModels };
          if (model) defaultModels[engine] = model;
          else delete defaultModels[engine];
          return {
            defaultModels,
            ...(recalled ? { defaultEfforts: { ...settings.defaultEfforts, [engine]: recalled } } : {}),
          };
        });
      }
    },
    setProvider: async (engine, providerId) => {
      const active = get().active;
      try {
        if (active?.engine === engine && active.sessionId) {
          await ipc.rememberSessionProvider(engine, active.sessionId, providerId);
          const key = sessionKey(engine, active.sessionId, active.workspacePath);
          patchSession(set, key, { activeProvider: providerId });
          if (get().active === active) stampActiveTab({ provider: undefined });
        } else {
          await ipc.setCurrentProvider(engine, providerId);
          set({ providers: { ...get().providers, [engine]: providerId } });
          if (get().active === active && active?.engine === engine) {
            stampActiveTab({ provider: providerId || undefined });
          }
          notifyCliConfigChanged();
        }
        set({ actionError: null });
      } catch (error) {
        // Migration conflicts and failed writes must not leave a checkmark
        // on a channel the backend never accepted.
        set({ actionError: errorText(error) });
      }
    },
    pinModels: async (updates, persist = true) => {
      const entries = Object.entries(updates).filter(([, model]) =>
        model.trim(),
      );
      if (entries.length === 0) return;
      const models = { ...get().models };
      for (const [engine, model] of entries) models[engine] = model;
      set({ models });
      if (!persist) return;
      await persistSettings((settings) => ({
        defaultModels: {
          ...settings.defaultModels,
          ...Object.fromEntries(entries),
        },
      }));
    },

    setThreadLimit: (limit) => {
      set({ threadLimit: Math.max(1, Math.floor(limit)) });
    },

    setSendShortcut: (shortcut) => {
      set({ sendShortcut: shortcut });
    },
    setThinkingAutoCollapse: (autoCollapse) => {
      set({ thinkingAutoCollapse: autoCollapse });
    },
    setWideLayout: (wide) => {
      set({ wideLayout: wide });
    },
  };
}
