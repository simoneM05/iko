import { useSyncExternalStore, type ComponentType } from "react";

/**
 * Registri interni dell'interfaccia (impostazioni, schede del pannello
 * laterale, palette dei comandi). Prima vivevano nel pacchetto
 * `@thock/plugin-sdk`, che è stato tolto insieme al sistema plugin: le
 * funzioni di base dell'app li usano ancora per registrare le proprie voci.
 */

export type Disposer = () => void;

/** Settings section entry. `key` is the `?page=` value. */
export interface SettingsSectionDef {
  id: string;
  /** Settings nav key (URL-stable). */
  key: string;
  /** Resolved at render time so language flips re-label the rail. */
  label: () => string;
  icon?: ComponentType<{ className?: string }>;
  /** Nav group id: System system / CLI Management cli / Workspaces & data
   *  workspace / Other misc. Unknown groups are appended after the known ones. */
  group: string;
  /** Rail order within the group. */
  order: number;
  component: ComponentType;
}

/** Chat right-panel tab (files / changes). */
export interface PanelTabDef {
  id: string;
  label: () => string;
  icon?: ComponentType<{ className?: string }>;
  /** `visible` is false while the tab stays mounted but is not on screen:
   *  it must then read and watch nothing. */
  component: ComponentType<{ workspacePath: string; visible?: boolean }>;
  order?: number;
}

/** Command palette entry. */
export interface CommandDef {
  id: string;
  /** Resolved at palette render time so language flips re-title rows. */
  title: () => string;
  /** Extra match terms (aliases, pinyin) beyond the title. */
  keywords?: () => string[];
  run: () => void;
  /** Leading glyph; one concept = one icon (packages/ui/src/kit/icons.ts). */
  icon?: ComponentType<{ className?: string; width?: number | string; height?: number | string; strokeWidth?: number | string }>;
  /** Right-hand context text, e.g. the project a conversation belongs to. */
  hint?: () => string | undefined;
  /** Keyboard shortcut drawn as keycaps on the right ("Ctrl Shift G"). */
  shortcut?: string;
  /** Palette group. Actions list first; conversations are shown only a few
   *  at a time until the user types. Defaults to "action". */
  group?: "action" | "conversation";
}

/**
 * Extension-point registry. Features register entries; UI surfaces read them
 * via `useRegistry`, which re-renders on every change. Register is upsert
 * semantics so HMR never throws on duplicates; a disposer only removes the
 * exact entry it registered (identity check), so a stale disposer can't evict
 * a newer registration under the same id.
 */
export class Registry<T extends { id: string }> {
  private entries = new Map<string, T>();
  private listeners = new Set<() => void>();
  private snapshot: readonly T[] = [];

  register(entry: T): Disposer {
    this.entries.set(entry.id, entry);
    this.emit();
    let disposed = false;
    return () => {
      if (disposed || this.entries.get(entry.id) !== entry) return;
      disposed = true;
      this.entries.delete(entry.id);
      this.emit();
    };
  }

  get(id: string): T | undefined {
    return this.entries.get(id);
  }

  getSnapshot = (): readonly T[] => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit() {
    this.snapshot = [...this.entries.values()];
    for (const listener of this.listeners) listener();
  }
}

export function useRegistry<T extends { id: string }>(registry: Registry<T>): readonly T[] {
  return useSyncExternalStore(registry.subscribe, registry.getSnapshot);
}

/** Settings nav/page registry. */
export const settingsRegistry = new Registry<SettingsSectionDef>();

/** Chat right-panel tab registry. */
export const panelTabRegistry = new Registry<PanelTabDef>();

/** Command palette registry. */
export const commandRegistry = new Registry<CommandDef>();

/**
 * Sort comparator: `order` ascending; a missing order sorts after every
 * declared one; ties fall back to the id so the order is stable and
 * independent of registration order.
 */
export function compareByOrder<T extends { id: string; order?: number }>(a: T, b: T): number {
  const ao = a.order ?? Number.MAX_SAFE_INTEGER;
  const bo = b.order ?? Number.MAX_SAFE_INTEGER;
  if (ao !== bo) return ao - bo;
  return a.id.localeCompare(b.id);
}
