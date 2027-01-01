import { STATUSES, type Status } from "./kind";

/**
 * How the Tracker was left, on this device. Hidden columns and what to do
 * first are kept per project, and also as the last choice made anywhere: what
 * a project never opened before starts from.
 */
type Pref = "hidden" | "work" | "ghBannerHidden";
const key = (pref: Pref, project?: string | null) => `thock.tracker.${pref}${project ? `:${project}` : ""}`;

export const recall = (pref: Pref, project?: string | null): string | null => globalThis.localStorage?.getItem(key(pref, project)) ?? null;

export function remember(pref: Pref, value: string, project?: string | null) {
  globalThis.localStorage?.setItem(key(pref), value);
  if (project) globalThis.localStorage?.setItem(key(pref, project), value);
}

/** The project's value, else the last one chosen, when still a valid one. */
export function recallOneOf<T extends string>(pref: Pref, allowed: readonly T[], fallback: T, project?: string | null): T {
  const value = (project && recall(pref, project)) || recall(pref);
  return (allowed as readonly string[]).includes(value ?? "") ? (value as T) : fallback;
}

/** The columns the user hid; every one shows when none was saved, or when
 *  what was saved cannot be read. */
export function recallHidden(project: string | null): Status[] {
  try {
    const saved: unknown = JSON.parse((project && recall("hidden", project)) || recall("hidden") || "[]");
    return Array.isArray(saved) ? STATUSES.filter((s) => saved.includes(s)) : [];
  } catch {
    return [];
  }
}
