import type { GithubIssue } from "@thock/ipc/ipc";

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

/** The issues the search leaves. `found`: issues GitHub's search returned for
 *  this same query; they match it even when the text is only in their
 *  description, which is not loaded. */
export function searchIssues(issues: GithubIssue[], query: string, found: ReadonlySet<number> = new Set()): GithubIssue[] {
  return issues.filter((issue) => found.has(issue.number) || matches(issue, query));
}
