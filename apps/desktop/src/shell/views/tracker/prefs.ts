import { DEFAULT_FILTERS, type Filters } from "./filters";
import { FACETS, STATUSES } from "./kind";

/**
 * How the Tracker was left, on this device. View, grouping and filters are
 * kept per project, and also as the last choice made anywhere: what a project
 * never opened before starts from.
 */
type Pref = "view" | "group" | "filters" | "work" | "ghBannerHidden";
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

function parseFilters(text: string | null): Filters | null {
  try {
    const saved = JSON.parse(text ?? "null") as Partial<Record<string, unknown>> | null;
    if (!saved || typeof saved !== "object") return null;
    const out = { ...DEFAULT_FILTERS };
    for (const facet of FACETS) {
      const values = saved[facet];
      if (Array.isArray(values)) out[facet] = values.filter((v): v is string => typeof v === "string");
    }
    out.status = out.status.filter((s) => (STATUSES as readonly string[]).includes(s));
    return out;
  } catch {
    return null;
  }
}

/** A new project takes only the statuses of the last filters: areas and
 *  people are names of one repository. */
export function recallFilters(project: string | null): Filters {
  const own = project ? parseFilters(recall("filters", project)) : null;
  if (own) return own;
  const last = parseFilters(recall("filters"));
  return last ? { ...DEFAULT_FILTERS, status: last.status } : DEFAULT_FILTERS;
}
