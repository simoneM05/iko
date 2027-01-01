import type { GithubChoices, GithubIssue, GithubIssueUpdate } from "@thock/ipc/ipc";
import { openBlockers, type IssueIndex } from "./map";

/**
 * What an issue is (kind) and where it stands (status). Pure functions, no
 * React.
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

/** "area: interfaccia" → "interfaccia". */
export const areaName = (label: string) => label.replace(/^area:\s*/i, "");

/** Where an issue stands: the board's columns, in their order. */
export const STATUSES = ["ready", "doing", "blocked", "done"] as const;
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
