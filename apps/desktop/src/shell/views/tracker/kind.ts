import type { GithubChoices, GithubIssue, GithubIssueUpdate } from "@thock/ipc/ipc";
import { openBlockers, type IssueIndex } from "./map";

/**
 * What an issue is (kind), where it belongs (area) and where it stands
 * (status), and grouping by them. Pure functions, no React.
 *
 * The kind is GitHub's issue type when the owner uses them, else it is read
 * from the labels (this repository uses "bug", "enhancement" and the
 * wayfinder:* labels).
 */
export const KINDS = ["bug", "feature", "task", "decision", "research", "prototype", "map", "question", "docs", "other"] as const;
export type Kind = (typeof KINDS)[number];

const BY_TYPE: Record<string, Kind> = { bug: "bug", feature: "feature", task: "task", enhancement: "feature" };
const BY_LABEL: Array<[RegExp, Kind]> = [
  [/^bug$/i, "bug"],
  [/^wayfinder:map$/i, "map"],
  [/^wayfinder:task$/i, "task"],
  [/^wayfinder:grilling$/i, "decision"],
  [/^wayfinder:research$/i, "research"],
  [/^wayfinder:prototype$/i, "prototype"],
  [/^(enhancement|feature|feat)$/i, "feature"],
  [/^question$/i, "question"],
  [/^(documentation|docs)$/i, "docs"],
];

/** The kind a label stands for, or null when it says something else. */
export function kindOfLabel(name: string): Kind | null {
  return BY_LABEL.find(([pattern]) => pattern.test(name.trim()))?.[1] ?? null;
}

const kindOfType = (type: string): Kind => BY_TYPE[type.toLowerCase()] ?? "other";

export function kindOf(issue: GithubIssue): Kind {
  if (issue.issueType) return kindOfType(issue.issueType);
  for (const [pattern, kind] of BY_LABEL) if (issue.labels.some((l) => pattern.test(l.name.trim()))) return kind;
  return "other";
}

/** Name of a type Thock has no word for ("Epic"), shown as GitHub writes it. */
export function customType(issue: GithubIssue): string | null {
  return issue.issueType && kindOfType(issue.issueType) === "other" ? issue.issueType : null;
}

/** One entry of the type picker: a GitHub issue type, or the label that stands
 *  for the kind where there is no such type. */
export interface KindChoice {
  kind: Kind;
  type: string | null;
  label: { name: string; color: string } | null;
}

/** GitHub's own types first, then the kinds only the labels can say. */
export function kindChoices({ types, labels }: Pick<GithubChoices, "types" | "labels">): KindChoice[] {
  const out: KindChoice[] = types.map((type) => ({ kind: kindOfType(type), type, label: null }));
  for (const label of labels) {
    const kind = kindOfLabel(label.name);
    if (kind && !out.some((c) => c.kind === kind)) out.push({ kind, type: null, label });
  }
  return out.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
}

/** The change that makes `choice` (null: no type) the issue's kind: sets the
 *  GitHub type and drops labels that would say another kind. Other labels are
 *  not touched; null when nothing changes. */
export function kindUpdate(
  issue: GithubIssue,
  choice: KindChoice | null,
): { update: GithubIssueUpdate; patch: Partial<GithubIssue> } | null {
  const labels = issue.labels.filter((l) => {
    const says = kindOfLabel(l.name);
    return says === null || (choice !== null && choice.kind !== "other" && says === choice.kind);
  });
  if (choice?.label && !labels.some((l) => l.name === choice.label!.name)) labels.push(choice.label);
  const type = choice?.type ?? null;
  const sameLabels = labels.length === issue.labels.length && labels.every((l, i) => l.name === issue.labels[i].name);
  if (sameLabels && type === issue.issueType) return null;
  return {
    update: {
      ...(type !== issue.issueType && { issueType: type ?? "" }),
      ...(!sameLabels && { labels: labels.map((l) => l.name) }),
    },
    patch: { issueType: type, labels },
  };
}

const AREA = /^area:\s*/i;
export const isAreaLabel = (name: string) => AREA.test(name);
/** "area: interfaccia" → "interfaccia". */
export const areaName = (label: string) => label.replace(AREA, "");

/** The issue's area, null when it has none. */
export function areaOf(issue: GithubIssue): string | null {
  const label = issue.labels.find((l) => isAreaLabel(l.name));
  return label ? areaName(label.name) : null;
}

/** Where an issue stands, in the order work moves. */
export const STATUSES = ["doing", "ready", "blocked", "done"] as const;
export type Status = (typeof STATUSES)[number];
const DOING_LABEL = /^(status: ?)?(in[ -]progress|in corso|wip|doing)$/i;

/** GitHub only knows open and closed. An open issue is blocked while something
 *  it waits on is open, in progress once someone is assigned or a label says
 *  so, and ready otherwise. */
export function statusOf(issue: GithubIssue, index: IssueIndex): Status {
  if (issue.closed) return "done";
  if (openBlockers(issue, index).length > 0) return "blocked";
  if (issue.assignees.length > 0 || issue.labels.some((l) => DOING_LABEL.test(l.name.trim()))) return "doing";
  return "ready";
}

/** What issues can be filtered and grouped by. An issue has one value for
 *  each, except people: one per assignee. "" is "none". */
export const FACETS = ["status", "kind", "area", "assignee"] as const;
export type Facet = (typeof FACETS)[number];

export function facetValues(issue: GithubIssue, facet: Facet, index: IssueIndex): string[] {
  switch (facet) {
    case "status":
      return [statusOf(issue, index)];
    case "kind":
      return [kindOf(issue)];
    case "area":
      return [areaOf(issue) ?? ""];
    case "assignee":
      return issue.assignees.length > 0 ? issue.assignees : [""];
  }
}

/** Kinds and statuses in their own order, areas and people alphabetically,
 *  "none" last. */
export function compareFacet(facet: Facet, a: string, b: string): number {
  if (facet === "kind") return KINDS.indexOf(a as Kind) - KINDS.indexOf(b as Kind);
  if (facet === "status") return STATUSES.indexOf(a as Status) - STATUSES.indexOf(b as Status);
  return Number(a === "") - Number(b === "") || a.localeCompare(b);
}

export const GROUPS = ["status", "kind", "area", "assignee", "none"] as const;
export type GroupBy = (typeof GROUPS)[number];

export interface IssueGroup {
  key: string;
  issues: GithubIssue[];
}

/** Groups in a stable order; inside each, issues keep theirs. */
export function groupIssues(issues: GithubIssue[], by: GroupBy, index: IssueIndex): IssueGroup[] {
  if (by === "none") return [{ key: "", issues }];
  const groups = new Map<string, GithubIssue[]>();
  for (const issue of issues) {
    for (const key of facetValues(issue, by, index)) {
      const list = groups.get(key);
      if (list) list.push(issue);
      else groups.set(key, [issue]);
    }
  }
  return [...groups].map(([key, list]) => ({ key, issues: list })).sort((a, b) => compareFacet(by, a.key, b.key));
}
