import { useSyncExternalStore } from "react";
import { ipc, type CompanionSettings } from "@thock/ipc";
import { DEFAULT_COMPANION } from "./models";

/**
 * Which companion and how it behaves, shared by the settings page and the
 * runtime of the main window: a change is seen at once everywhere.
 */

export const DEFAULT_PREFS: CompanionSettings = {
  enabled: false,
  selected: DEFAULT_COMPANION,
  when: "working",
  answer: true,
  size: "medium",
  motion: "lively",
};

export interface CompanionState {
  loaded: boolean;
  prefs: CompanionSettings;
  /** Last failure of the disk, in the backend's words. */
  error: string | null;
}

let state: CompanionState = { loaded: false, prefs: DEFAULT_PREFS, error: null };
const listeners = new Set<() => void>();

function set(patch: Partial<CompanionState>): void {
  state = { ...state, ...patch };
  for (const listener of [...listeners]) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const companionState = (): CompanionState => state;
export const subscribeCompanions = subscribe;
export const useCompanions = (): CompanionState => useSyncExternalStore(subscribe, companionState);

const failed = (error: unknown) => set({ error: String(error) });

let queue: Promise<unknown> = Promise.resolve();
/** Writes leave one at a time: the backend runs its commands side by side, and
 *  an older value could land last. */
function inOrder<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work);
  queue = next.catch(() => {});
  return next;
}

let loading: Promise<void> | null = null;

/** Reads the settings once; a failed read can be tried again. */
export function loadCompanions(): Promise<void> {
  return (loading ??= (async () => {
    try {
      const settings = await ipc.getAppSettings();
      set({ loaded: true, prefs: { ...DEFAULT_PREFS, ...settings?.companion }, error: null });
    } catch (error) {
      loading = null;
      failed(error);
    }
  })());
}

/** Changes the behaviour now, saves it, and takes it back if that fails. */
export async function updatePrefs(patch: Partial<Omit<CompanionSettings, "position">>): Promise<void> {
  const before = state.prefs;
  set({ prefs: { ...before, ...patch }, error: null });
  try {
    await inOrder(() => ipc.updateCompanion(patch));
  } catch (error) {
    // Only the fields of this change, and only where nothing newer was chosen.
    const back = Object.fromEntries(
      (Object.keys(patch) as (keyof typeof patch)[])
        .filter((key) => state.prefs[key] === patch[key])
        .map((key) => [key, before[key]]),
    );
    set({ prefs: { ...state.prefs, ...back } });
    failed(error);
  }
}
