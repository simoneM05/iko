import type { GithubIssue } from "@thock/ipc/ipc";

/**
 * How a repository's issues relate: parents with sub-issues, and what waits on
 * what. Pure functions, no React.
 */

/** Every loaded issue and its relations, computed once per load. */
export interface IssueIndex {
  byNumber: ReadonlyMap<number, GithubIssue>;
  /** Issues that wait on each number. */
  waiting: ReadonlyMap<number, number[]>;
  /** Loaded sub-issues of each number. */
  children: ReadonlyMap<number, GithubIssue[]>;
}

/** An issue closed between the open and closed requests arrives twice: the
 *  later copy (closed) wins. */
export function indexOf(issues: GithubIssue[]): IssueIndex {
  const byNumber = new Map(issues.map((i) => [i.number, i]));
  const waiting = new Map<number, number[]>();
  const children = new Map<number, GithubIssue[]>();
  const push = <T,>(map: Map<number, T[]>, key: number, value: T) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const issue of [...byNumber.values()].sort((a, b) => a.number - b.number)) {
    for (const n of issue.blockedBy) push(waiting, n, issue.number);
    if (issue.parent !== null) push(children, issue.parent, issue);
  }
  return { byNumber, waiting, children };
}

/** Blockers still open. One that was not loaded (old, or closed long ago) is
 *  not counted: the Tracker cannot tell, and GitHub shows it on the issue. */
export function openBlockers(issue: GithubIssue, index: IssueIndex): number[] {
  return issue.blockedBy.filter((n) => index.byNumber.get(n)?.closed === false);
}

/** Open issues that closing `number` helps to unblock. */
export function openDependents(number: number, index: IssueIndex): number[] {
  return (index.waiting.get(number) ?? []).filter((n) => !index.byNumber.get(n)?.closed);
}
