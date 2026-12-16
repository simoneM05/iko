import type { GithubIssue, GithubRelationChange } from "@thock/ipc/ipc";

/**
 * How a repository's issues relate: parents with sub-issues, what waits on
 * what, and the Map's paths. Pure functions, no React.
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

/** An issue with everything it waits on and everything that waits on it, all
 *  the way up and down. */
export function chainOf(number: number, index: IssueIndex): Set<number> {
  const chain = new Set([number]);
  const follow = (next: (n: number) => number[]) => {
    const seen = new Set([number]);
    for (const n of seen) for (const m of next(n)) seen.add(m);
    for (const n of seen) chain.add(n);
  };
  follow((n) => openBlockers(index.byNumber.get(n)!, index));
  follow((n) => openDependents(n, index));
  return chain;
}

/** How many open steps lead to each issue of `pool`: 0 waits on none of them.
 *  Cycles (GitHub can return them) are cut where they close. */
function depthsOf(pool: ReadonlyMap<number, GithubIssue>): Map<number, number> {
  const depth = new Map<number, number>();
  const visiting = new Set<number>();
  const depthOf = (issue: GithubIssue): number => {
    const known = depth.get(issue.number);
    if (known !== undefined) return known;
    if (visiting.has(issue.number)) return 0;
    visiting.add(issue.number);
    let d = 0;
    for (const n of issue.blockedBy) {
      const blocker = pool.get(n);
      if (blocker) d = Math.max(d, depthOf(blocker) + 1);
    }
    visiting.delete(issue.number);
    depth.set(issue.number, d);
    return d;
  };
  for (const issue of pool.values()) depthOf(issue);
  return depth;
}

export interface PathNode {
  issue: GithubIssue;
  /** Open issues after this one, directly or down the line. */
  unblocks: number;
  /** Open blockers that are not already on the way to it. */
  alsoWaits: number[];
  /** False when the filters hide it and it is here only to lead to others. */
  matches: boolean;
  children: PathNode[];
}
export interface IssueMap {
  /** Issues that unblock others, the ones that unblock most first. */
  paths: PathNode[];
  /** Shown open issues nothing here waits on, and that wait on nothing here. */
  free: GithubIssue[];
  /** Shown closed issues. */
  done: GithubIssue[];
}

/** Parents with something to show: open first, then the larger ones. */
export function parentsOf(index: IssueIndex, shown: GithubIssue[]): GithubIssue[] {
  const visible = new Set(shown.map((i) => i.number));
  const size = (i: GithubIssue) => Math.max(i.subTotal, index.children.get(i.number)?.length ?? 0);
  return [...index.children]
    .filter(([number, members]) => visible.has(number) || members.some((i) => visible.has(i.number)))
    .flatMap(([number]) => index.byNumber.get(number) ?? [])
    .sort((a, b) => Number(a.closed) - Number(b.closed) || size(b) - size(a));
}

/** Sub-issues of `parent`, and theirs. */
function descendantsOf(parent: number, index: IssueIndex): Set<number> {
  const found = new Set<number>();
  const visit = (number: number) => {
    for (const child of index.children.get(number) ?? []) {
      if (found.has(child.number)) continue;
      found.add(child.number);
      visit(child.number);
    }
  };
  visit(parent);
  return found;
}

/**
 * The Map of what passes the filters (`shown`), or of one parent's sub-issues.
 *
 * Each issue appears once, under the blocker furthest down the line: closing
 * that one is what frees it. The tree comes from every open issue, so a filter
 * never moves one: a hidden issue stays, marked, while it leads to a shown one.
 */
export function mapOf(index: IssueIndex, shown: GithubIssue[], parent: number | null = null): IssueMap {
  const scope = parent === null ? null : descendantsOf(parent, index);
  const inScope = (i: GithubIssue) => scope === null || scope.has(i.number);
  const linked = (i: GithubIssue) => openBlockers(i, index).length > 0 || openDependents(i.number, index).length > 0;
  // A parent with no links of its own is a container, not a step.
  const isStep = (i: GithubIssue) => !index.children.has(i.number) || linked(i);
  const pool = new Map([...index.byNumber].filter(([, i]) => !i.closed && inScope(i) && isStep(i)));
  const visible = new Set(shown.map((i) => i.number));

  const depth = depthsOf(pool);
  const at = (n: number) => depth.get(n) ?? 0;
  const under = new Map<number, number[]>();
  const roots: number[] = [];
  for (const issue of pool.values()) {
    // Strictly shallower, so a cut cycle cannot hang an issue under itself.
    const blockers = issue.blockedBy.filter((n) => pool.has(n) && at(n) < at(issue.number)).sort((a, b) => at(b) - at(a) || a - b);
    if (blockers.length === 0) roots.push(issue.number);
    else under.set(blockers[0], [...(under.get(blockers[0]) ?? []), issue.number]);
  }

  const reach = (number: number): number => {
    const seen = new Set([number]);
    const queue = [number];
    for (const n of queue) {
      for (const next of openDependents(n, index)) {
        if (!pool.has(next) || seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    return seen.size - 1;
  };
  const nodeOf = (number: number, above: number[]): PathNode => {
    const issue = pool.get(number)!;
    return {
      issue,
      unblocks: reach(number),
      alsoWaits: openBlockers(issue, index).filter((n) => !above.includes(n)),
      matches: visible.has(number),
      children: nodesOf(under.get(number) ?? [], [...above, number]),
    };
  };
  const nodesOf = (numbers: number[], above: number[]): PathNode[] =>
    numbers
      .map((n) => nodeOf(n, above))
      .filter((node) => node.matches || node.children.length > 0)
      .sort((a, b) => b.unblocks - a.unblocks || a.issue.number - b.issue.number);

  const trees = nodesOf(roots, []);
  return {
    // `unblocks` and not `children`: an issue whose next ones are filtered
    // out, or hang under another blocker, is still a place to start from.
    paths: trees.filter((n) => n.unblocks > 0),
    free: trees.filter((n) => n.unblocks === 0).map((n) => n.issue),
    done: shown.filter((i) => i.closed && inScope(i) && !index.children.has(i.number)),
  };
}

/** One thing that dropping an issue on another can mean. */
export interface LinkChoice {
  kind: "before" | "after" | "part" | "unlink";
  /** The issue that changes, how, and what it looks like after. */
  number: number;
  change: GithubRelationChange;
  patch: Partial<GithubIssue>;
}

/** The links `from` and `to` can still have: none that is already there, or
 *  that would close a circle. When one waits on the other, also undoing it. */
export function linkChoices(from: number, to: number, index: IssueIndex): LinkChoice[] {
  const a = index.byNumber.get(from);
  const b = index.byNumber.get(to);
  if (!a || !b || from === to) return [];
  /** Whether `start` gets to `goal` by following `next`. */
  const reaches = (start: number, goal: number, next: (i: GithubIssue) => number[]) => {
    const seen = new Set([start]);
    for (const n of seen) {
      const issue = index.byNumber.get(n);
      if (issue) for (const m of next(issue)) seen.add(m);
    }
    return seen.has(goal);
  };
  const waits = (i: GithubIssue) => i.blockedBy;
  const parents = (i: GithubIssue) => (i.parent === null ? [] : [i.parent]);
  const wait = (kind: "before" | "after", issue: GithubIssue, other: number): LinkChoice[] =>
    issue.blockedBy.includes(other) || reaches(other, issue.number, waits)
      ? []
      : [{ kind, number: issue.number, change: { kind: "addBlocker", other }, patch: { blockedBy: [...issue.blockedBy, other] } }];
  const free = (issue: GithubIssue, other: number): LinkChoice[] =>
    issue.blockedBy.includes(other)
      ? [{ kind: "unlink", number: issue.number, change: { kind: "removeBlocker", other }, patch: { blockedBy: issue.blockedBy.filter((n) => n !== other) } }]
      : [];
  return [
    ...wait("before", b, from),
    ...wait("after", a, to),
    ...(a.parent === to || reaches(to, from, parents)
      ? []
      : [{ kind: "part" as const, number: from, change: { kind: "setParent" as const, other: to }, patch: { parent: to } }]),
    // GitHub can hold a circle of two: undo one side at a time.
    ...[...free(b, from), ...free(a, to)].slice(0, 1),
  ];
}
