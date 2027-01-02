import type { CommitInfo, CommitRef } from "@thock/ipc";
import type { BranchPlace } from "./reading";
import type { Work } from "./work";

/** A folder that has the repository checked out. */
export interface HeldFolder {
  path: string;
  branch: string;
  /** Files not in a commit. */
  files: number;
}

export interface LocalBranch extends BranchPlace {
  tip?: CommitInfo;
  work?: Work;
  files: number;
  /** Commits to push and to pull; undefined when it is not on the remote. */
  ahead?: number;
  behind?: number;
}

export interface RepoModel {
  base: string;
  /** The main one first, then those with a chat or a folder by name, then the newest. */
  branches: LocalBranch[];
  /** On the remote and not here. */
  remotes: { name: string; tip: CommitInfo }[];
  tags: { name: string; commit: CommitInfo }[];
}

const isLocal = (ref: CommitRef) => ref.kind === "head" || ref.kind === "branch";
const short = (name: string) => name.slice(name.indexOf("/") + 1);

/** Every commit that can be reached from some others, themselves included. */
export function reach(commits: readonly CommitInfo[], ...from: (string | undefined)[]): Set<string> {
  const byId = new Map(commits.map((commit) => [commit.id, commit]));
  const seen = new Set<string>();
  const next = from.filter((id) => id !== undefined);
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    const commit = byId.get(id);
    if (!commit || seen.has(id)) continue;
    seen.add(id);
    next.push(...commit.parents);
  }
  return seen;
}

/** The commit a branch is at: a local one, or `origin/…`. */
export const tipOf = (commits: readonly CommitInfo[], name: string) =>
  commits.find((commit) => commit.refs.some((ref) => ref.name === name && ref.kind !== "tag"));

/** The commits of a branch, newest first. */
export function commitsOf(commits: readonly CommitInfo[], name: string): CommitInfo[] {
  const has = reach(commits, tipOf(commits, name)?.id);
  return commits.filter((commit) => has.has(commit.id));
}

/** What a rebase can write again: what the branch has more than the main one,
 *  or, on the main one, what was not pushed. */
export function ownCommits(commits: readonly CommitInfo[], name: string, base: string): CommitInfo[] {
  const old = reach(commits, tipOf(commits, name === base ? `origin/${base}` : base)?.id);
  return commitsOf(commits, name).filter((commit) => !old.has(commit.id) && commit.parents.length < 2);
}

/** Commits of a branch to push and to pull; empty when it is not on the remote. */
export function distance(commits: readonly CommitInfo[], name: string): { ahead?: number; behind?: number } {
  const there = tipOf(commits, `origin/${name}`);
  if (!there) return {};
  const [mine, theirs] = [reach(commits, tipOf(commits, name)?.id), reach(commits, there.id)];
  return { ahead: [...mine].filter((id) => !theirs.has(id)).length, behind: [...theirs].filter((id) => !mine.has(id)).length };
}

export interface BranchParts {
  /** It has a place on the remote. */
  published: boolean;
  /** Only here. */
  fresh: CommitInfo[];
  /** Only on the remote. */
  coming: CommitInfo[];
  /** Here and on the remote, without what the main branch has too. */
  done: CommitInfo[];
  /** All of it is in the main branch, by a merge: one just made is not. */
  merged: boolean;
  /** The newest commit it shares with the main branch. */
  start?: CommitInfo;
}

/** The commits the main branch itself was at, without those a merge brought. */
function wayOf(commits: readonly CommitInfo[], base: string): Set<string> {
  const byId = new Map(commits.map((commit) => [commit.id, commit]));
  const way = new Set<string>();
  for (const name of [base, `origin/${base}`])
    for (let at = tipOf(commits, name); at && !way.has(at.id); at = byId.get(at.parents[0])) way.add(at.id);
  return way;
}

/** The commits of a branch, by what is still to be done with them. */
export function branchParts(commits: readonly CommitInfo[], name: string, base: string): BranchParts {
  const mine = reach(commits, tipOf(commits, name)?.id);
  const there = name.startsWith("origin/") ? tipOf(commits, name) : tipOf(commits, `origin/${name}`);
  const theirs = reach(commits, there?.id);
  const isBase = name === base;
  const shared = isBase ? new Set<string>() : reach(commits, tipOf(commits, base)?.id, tipOf(commits, `origin/${base}`)?.id);
  const own = commits.filter((commit) => mine.has(commit.id) && !shared.has(commit.id));
  const tip = tipOf(commits, name);
  return {
    merged: !isBase && tip !== undefined && shared.has(tip.id) && !wayOf(commits, base).has(tip.id),
    published: there !== undefined,
    fresh: own.filter((commit) => !theirs.has(commit.id)),
    coming: commits.filter((commit) => theirs.has(commit.id) && !mine.has(commit.id) && !shared.has(commit.id)),
    done: own.filter((commit) => theirs.has(commit.id)),
    start: isBase ? undefined : commits.find((commit) => mine.has(commit.id) && shared.has(commit.id)),
  };
}

export function repoModel({ commits, folders, works }: { commits: readonly CommitInfo[]; folders: readonly HeldFolder[]; works: readonly Work[] }): RepoModel {
  const local = new Map<string, CommitInfo>();
  const remote = new Map<string, CommitInfo>();
  const tags: RepoModel["tags"] = [];
  for (const commit of commits)
    for (const ref of commit.refs) {
      if (isLocal(ref)) local.set(ref.name, commit);
      else if (ref.kind === "tag") tags.push({ name: ref.name, commit });
      else remote.set(short(ref.name), commit);
    }
  const base = ["main", "master"].find((name) => local.has(name)) ?? folders[0]?.branch ?? "main";
  const branches = [...local].map(([name, tip]): LocalBranch => {
    const folder = folders.find((each) => each.branch === name);
    return {
      name, tip, path: folder?.path, files: folder?.files ?? 0,
      work: folder && works.find((work) => work.path === folder.path),
      ...distance(commits, name),
    };
  });
  const rank = (branch: LocalBranch) => (branch.name === base ? 0 : branch.work ? 1 : branch.path ? 2 : 3);
  // Those in use by name: a commit must not move them under the pointer.
  branches.sort((a, b) => rank(a) - rank(b) || (a.path && b.path ? a.name.localeCompare(b.name) : 0));
  // What the main branch has already is not something to take.
  const taken = reach(commits, tipOf(commits, base)?.id, tipOf(commits, `origin/${base}`)?.id);
  return { base, branches, tags, remotes: [...remote].filter(([name, tip]) => !local.has(name) && !taken.has(tip.id)).map(([name, tip]) => ({ name, tip })) };
}
