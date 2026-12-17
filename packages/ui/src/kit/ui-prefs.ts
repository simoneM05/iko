import { useSyncExternalStore } from "react";

/**
 * How much chrome the new shell shows around the conversation. The defaults
 * are the minimal layout; Settings › General › Interface turns parts back on.
 * Stored in localStorage (display preferences only, nothing sensitive).
 */
export interface UiPrefs {
  /** Keycaps on sidebar controls: always visible, or only on hover/focus. */
  shortcutHints: "always" | "hover";
  /** Composer placeholder lists @ / # hints instead of a plain prompt. */
  composerHints: boolean;
  /** Icon pack for the kit's icons (icons.ts): Lucide, Phosphor (light) or Tabler. */
  iconPack: "lucide" | "phosphor" | "tabler";
  /** Sidebar conversations grouped by project or by AI (engine). */
  sidebarGroupBy: "project" | "engine";
}

export const UI_PREFS_DEFAULTS: UiPrefs = {
  shortcutHints: "hover",
  composerHints: false,
  iconPack: "lucide",
  sidebarGroupBy: "project",
};

const KEY = "thock.ui.prefs";

/**
 * Keys that were preferences once and are dropped from storage on read.
 * `statusBar` ("essential" | "full" | "hidden", the row under the composer)
 * went in #110: the row is always the essential one now (proxy only when on,
 * context and limits meters only once worth watching), and plan limits live
 * in the top-bar icon.
 */
const RETIRED_KEYS = ["statusBar"] as const;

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

function parse(raw: string | null): UiPrefs {
  if (!raw) return UI_PREFS_DEFAULTS;
  try {
    const value = JSON.parse(raw) as Partial<UiPrefs>;
    const pick = <K extends keyof UiPrefs>(key: K, ok: (v: unknown) => boolean): UiPrefs[K] =>
      ok(value[key]) ? (value[key] as UiPrefs[K]) : UI_PREFS_DEFAULTS[key];
    return {
      shortcutHints: pick("shortcutHints", (v) => v === "always" || v === "hover"),
      composerHints: pick("composerHints", (v) => typeof v === "boolean"),
      iconPack: pick("iconPack", (v) => v === "lucide" || v === "phosphor" || v === "tabler"),
      sidebarGroupBy: pick("sidebarGroupBy", (v) => v === "project" || v === "engine"),
    };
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

/** Root attribute the CSS reads (keycap hints are hidden by a rule, so no
 *  component has to subscribe just for that). */
function applyRootAttributes(prefs: UiPrefs): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.kShortcuts = prefs.shortcutHints;
}

export function setUiPref<K extends keyof UiPrefs>(key: K, value: UiPrefs[K]): void {
  const next = { ...readUiPrefs(), [key]: value };
  cache = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the choice still holds for this session.
  }
  applyRootAttributes(next);
  window.dispatchEvent(new Event(EVENT));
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
