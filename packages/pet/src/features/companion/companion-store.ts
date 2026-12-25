import { useSyncExternalStore } from "react";
import { ipc, type CompanionSettings } from "@thock/ipc";
import { checkCompanion, companionOf, companionText, type Companion } from "./format";
import { isModelId, modelById, MODEL_IDS, type ModelId } from "./models";

/**
 * The companions and how they behave, shared by the settings page and the
 * runtime of the main window: an edit is seen at once everywhere and reaches
 * the disk a moment later.
 */

/** Custom companions the page lets the user make; the backend stops at 40. */
export const MAX_CUSTOM = 24;
const SAVE_DELAY_MS = 300;

export const DEFAULT_PREFS: CompanionSettings = {
  enabled: false,
  selected: "core",
  when: "working",
  answer: true,
  size: "medium",
  motion: "lively",
};

export interface CompanionEntry {
  id: string;
  /** One of the models of the app, maybe changed by the user. */
  model: ModelId | null;
  /** Empty name = the model's own, said in the language of the app. */
  companion: Companion;
}

export interface CompanionState {
  loaded: boolean;
  prefs: CompanionSettings;
  /** Saved files by id: own companions, and changed models. */
  files: ReadonlyMap<string, Companion>;
  /** Last failure of the disk, in the backend's words. */
  error: string | null;
}

let state: CompanionState = { loaded: false, prefs: DEFAULT_PREFS, files: new Map(), error: null };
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

/** Reads settings and files once; a failed read can be tried again. */
export function loadCompanions(): Promise<void> {
  return (loading ??= (async () => {
    try {
      const [settings, files] = await Promise.all([ipc.getAppSettings(), ipc.listCompanions()]);
      const valid = new Map<string, Companion>();
      for (const { id, text } of files ?? []) {
        const result = checkCompanion(text);
        // Changed by hand and wrong now: left alone on disk, not shown.
        if (result.ok) valid.set(id, result.companion);
        else console.warn(`[companion] ${id} is not valid: ${result.error.code} at line ${result.error.line + 1}`);
      }
      set({ loaded: true, prefs: { ...DEFAULT_PREFS, ...settings?.companion }, files: valid, error: null });
    } catch (error) {
      loading = null;
      failed(error);
    }
  })());
}

export function entryOf({ files }: Pick<CompanionState, "files">, id: string): CompanionEntry {
  const saved = files.get(id);
  if (isModelId(id)) return { id, model: id, companion: saved ?? originalOf(id) };
  if (saved) return { id, model: null, companion: saved };
  return entryOf({ files }, DEFAULT_PREFS.selected);
}

const originals = new Map<ModelId, Companion>();
/** A model as the app ships it. Same object each time: drawings are cached on it. */
export function originalOf(id: ModelId): Companion {
  let original = originals.get(id);
  if (!original) originals.set(id, (original = companionOf(modelById(id), "")));
  return original;
}

/** The app's models, then the user's own in the order they were made. */
export function entriesOf(current: Pick<CompanionState, "files">): CompanionEntry[] {
  const own = [...current.files.keys()].filter((id) => !isModelId(id)).sort();
  return [...MODEL_IDS, ...own].map((id) => entryOf(current, id));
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

const unsaved = new Map<string, number>();

async function write(id: string): Promise<void> {
  window.clearTimeout(unsaved.get(id));
  unsaved.delete(id);
  const companion = state.files.get(id);
  if (!companion) return;
  try {
    await inOrder(() => ipc.saveCompanion(id, companionText(companion)));
  } catch (error) {
    failed(error);
  }
}

/** Sliders and typing change many times a second: one write when they rest. */
export function editCompanion(id: string, companion: Companion): void {
  set({ files: new Map(state.files).set(id, companion), error: null });
  window.clearTimeout(unsaved.get(id));
  unsaved.set(id, window.setTimeout(() => void write(id), SAVE_DELAY_MS));
}

/** Writes what is still waiting: the page closes or the window goes away. */
export function flushCompanions(): void {
  for (const id of [...unsaved.keys()]) void write(id);
}

export const customCount = ({ files }: Pick<CompanionState, "files">): number =>
  [...files.keys()].filter((id) => !isModelId(id)).length;

/** Saves a new companion and chooses it; null when there is no more room. */
export function createCompanion(companion: Companion): string | null {
  if (customCount(state) >= MAX_CUSTOM) return null;
  // Time first, so the files sort in the order they were made.
  const id = `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8) || "0"}`;
  set({ files: new Map(state.files).set(id, companion), error: null });
  void write(id);
  void updatePrefs({ selected: id });
  return id;
}

async function removeFile(id: string): Promise<void> {
  window.clearTimeout(unsaved.get(id));
  unsaved.delete(id);
  const before = state.files.get(id);
  if (!before) return;
  const files = new Map(state.files);
  files.delete(id);
  set({ files, error: null });
  try {
    await inOrder(() => ipc.deleteCompanion(id));
  } catch (error) {
    set({ files: new Map(state.files).set(id, before) });
    failed(error);
  }
}

export function deleteCompanion(id: string): void {
  if (isModelId(id)) return;
  if (state.prefs.selected === id) void updatePrefs({ selected: state.files.get(id)?.shape.body ?? DEFAULT_PREFS.selected });
  void removeFile(id);
}

/** Back to the model it comes from; an own companion keeps its name. */
export function resetCompanion(id: string): void {
  if (isModelId(id)) {
    void removeFile(id);
    return;
  }
  const companion = state.files.get(id);
  if (companion) editCompanion(id, companionOf(modelById(companion.shape.body), companion.name));
}
