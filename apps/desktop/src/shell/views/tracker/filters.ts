import type { GithubIssue } from "@thock/ipc/ipc";
import { compareFacet, FACETS, facetValues, STATUSES, type Facet } from "./kind";
import type { IssueIndex } from "./map";

/**
 * Search and filters of the Tracker. Values of one facet widen the result,
 * different facets narrow it; a facet with no value does not filter.
 */
export type Filters = Record<Facet, string[]>;

/** Finished work is out of the way until asked for. */
export const DEFAULT_FILTERS: Filters = { status: STATUSES.filter((s) => s !== "done"), kind: [], area: [], assignee: [] };

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((v) => b.includes(v));

/** Facets the user changed: what the chips under the bar show. */
export function activeFacets(filters: Filters): Facet[] {
  return FACETS.filter((f) => !sameSet(filters[f], DEFAULT_FILTERS[f]));
}

export function toggleValue(filters: Filters, facet: Facet, value: string): Filters {
  const now = filters[facet];
  const next = now.includes(value) ? now.filter((v) => v !== value) : [...now, value].sort((a, b) => compareFacet(facet, a, b));
  return { ...filters, [facet]: next };
}

/** `#12` or `12` matches the number, any other text the title, labels and
 *  people, case-insensitive. */
export function matches(issue: GithubIssue, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const n = /^#?(\d+)$/.exec(q);
  if (n) return issue.number === Number(n[1]);
  return (
    issue.title.toLowerCase().includes(q) ||
    issue.labels.some((l) => l.name.toLowerCase().includes(q)) ||
    issue.assignees.some((a) => a.toLowerCase().includes(q))
  );
}

/** What to show, and how many finished issues only the status filter hides.
 *  `found`: issues GitHub's search returned for this same query; they match
 *  it even when the text is only in their description, which is not loaded.
 *  The filters still apply to them. */
export function applyFilters(
  issues: GithubIssue[],
  filters: Filters,
  query: string,
  index: IssueIndex,
  found: ReadonlySet<number> = new Set(),
): { shown: GithubIssue[]; hiddenDone: number } {
  const shown: GithubIssue[] = [];
  let hiddenDone = 0;
  const passes = (issue: GithubIssue, facet: Facet) =>
    filters[facet].length === 0 || facetValues(issue, facet, index).some((v) => filters[facet].includes(v));
  for (const issue of issues) {
    const text = found.has(issue.number) || matches(issue, query);
    if (!text || !(["kind", "area", "assignee"] as const).every((f) => passes(issue, f))) continue;
    if (passes(issue, "status")) shown.push(issue);
    else if (issue.closed) hiddenDone += 1;
  }
  return { shown, hiddenDone };
}

export interface FacetOption {
  value: string;
  count: number;
}

/** Values each facet can take in this repository, with how many issues have
 *  them. A chosen value stays listed even when no issue has it any more. */
export function facetOptions(issues: GithubIssue[], filters: Filters, index: IssueIndex): Record<Facet, FacetOption[]> {
  const of = (facet: Facet): FacetOption[] => {
    const counts = new Map<string, number>(filters[facet].map((v) => [v, 0]));
    for (const issue of issues) for (const v of facetValues(issue, facet, index)) counts.set(v, (counts.get(v) ?? 0) + 1);
    return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => compareFacet(facet, a.value, b.value));
  };
  return { status: of("status"), kind: of("kind"), area: of("area"), assignee: of("assignee") };
}
