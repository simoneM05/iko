// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { CommitInfo, CommitRef } from "@thock/ipc";
import { branchKey, during, useDoing } from "@thock/git/features/git/panel/moves";
import { isQuiet, nextStep } from "@thock/git/features/git/panel/next-step";
import { branchParts, commitsOf, distance, ownCommits, repoModel, type LocalBranch } from "@thock/git/features/git/panel/repo-model";

const DAY = 86_400_000;
const NOW = 100 * DAY;
const at = (id: string, parents: string[], refs: CommitRef[] = [], more: Partial<CommitInfo> = {}): CommitInfo => ({
  id, parents, refs, summary: id, body: "", author: "Ada", email: "ada@example.com", authoredAt: NOW, committedAt: NOW, unpushed: false, ...more,
});
const here = (name: string): CommitRef => ({ name, kind: "branch" });
const there = (name: string): CommitRef => ({ name: `origin/${name}`, kind: "remote" });
const ids = (commits: readonly CommitInfo[]) => commits.map((commit) => commit.id);

/*  m3        main, a merge of "old"
 *  |\
 *  | o1      old
 *  m2        origin/main, started
 *  |  f2     feature
 *  |  f1     origin/feature, with r1 on top of it there
 *  m1  */
const HISTORY = [
  at("m3", ["m2", "o1"], [{ name: "main", kind: "head" }]),
  at("r1", ["f1"], [there("feature")]),
  at("f2", ["f1"], [here("feature")]),
  at("f1", ["m1"]),
  at("o1", ["m1"], [here("old")]),
  at("g1", ["m1"], [there("theirs")]),
  at("m2", ["m1"], [there("main"), here("started"), { name: "v1", kind: "tag" }]),
  at("m1", []),
];

describe("the branches of a repository", () => {
  it("splits the commits of a branch by what is left to do with them", () => {
    const parts = branchParts(HISTORY, "feature", "main");
    expect(ids(parts.coming)).toEqual(["r1"]);
    expect(ids(parts.fresh)).toEqual(["f2"]);
    expect(ids(parts.done)).toEqual(["f1"]);
    expect(parts.start?.id).toBe("m1");
    expect(distance(HISTORY, "feature")).toEqual({ ahead: 1, behind: 1 });
    expect(distance(HISTORY, "old")).toEqual({});
  });

  it("tells a merged branch from one that has just started", () => {
    expect(branchParts(HISTORY, "old", "main").merged).toBe(true);
    expect(branchParts(HISTORY, "started", "main").merged).toBe(false);
    expect(branchParts(HISTORY, "main", "main").merged).toBe(false);
  });

  it("offers to a rebase only what is not in the main branch, never a merge", () => {
    expect(ids(commitsOf(HISTORY, "feature"))).toEqual(["f2", "f1", "m1"]);
    expect(ids(ownCommits(HISTORY, "feature", "main"))).toEqual(["f2", "f1"]);
    // On the main one: what was not pushed, without the merge itself.
    expect(ids(ownCommits(HISTORY, "main", "main"))).toEqual(["o1"]);
  });

  it("puts the main branch first and the remote ones apart", () => {
    const work = { path: "/wt", title: "Fix it", engine: "codex", working: false };
    const model = repoModel({ commits: HISTORY, folders: [{ path: "/repo", branch: "main", files: 0 }, { path: "/wt", branch: "old", files: 2 }], works: [work] });
    expect(model.base).toBe("main");
    expect(model.branches.map((branch) => branch.name).slice(0, 2)).toEqual(["main", "old"]);
    expect(model.branches[1]).toMatchObject({ path: "/wt", files: 2, work });
    expect(model.remotes.map((one) => one.name)).toEqual(["theirs"]);
    expect(model.tags.map((one) => one.name)).toEqual(["v1"]);
  });

  it("asks one thing at a time, the nearest first", () => {
    const step = (name: string, more: Partial<LocalBranch> = {}, now = NOW) =>
      nextStep({ name, files: 0, tip: HISTORY.find((commit) => commit.refs.some((ref) => ref.name === name)), ...distance(HISTORY, name), ...more }, branchParts(HISTORY, name, "main"), "main", now);
    const work = { path: "/wt", title: "", engine: "claude", working: true };
    expect(step("feature", { path: "/wt", files: 1, work })).toBe("working");
    expect(step("feature", { path: "/wt", files: 1 })).toBe("commit");
    expect(step("feature", { path: "/wt" })).toBe("pull");
    expect(step("feature")).toBe("push");
    expect(step("feature", {}, NOW + 15 * DAY)).toBe("idle");
    expect(step("old")).toBe("merged");
    expect(step("started")).toBe("empty");
    const pushed = [at("p1", ["m1"], [here("done"), there("done")]), ...HISTORY];
    const done = { name: "done", files: 0, tip: pushed[0], path: "/wt", ...distance(pushed, "done") };
    expect(nextStep(done, branchParts(pushed, "done", "main"), "main", NOW)).toBe("pr");
    expect(nextStep({ ...done, work: { ...work, working: false, pull: 7 } }, branchParts(pushed, "done", "main"), "main", NOW)).toBe("review");
    expect([isQuiet("push"), isQuiet("review"), isQuiet("clean")]).toEqual([false, false, true]);
  });

  it("shows a branch at work until the command ends, also when it fails", async () => {
    expect(branchKey("/repo", "origin/a/b")).toBe(branchKey("/repo", "a/b"));
    let fail = (_: Error) => {};
    const running = during("/repo a", "push", () => new Promise((_, reject) => { fail = reject; }));
    expect(useDoing.getState()).toEqual({ "/repo a": "push" });
    fail(new Error("no network"));
    await expect(running).rejects.toThrow("no network");
    expect(useDoing.getState()).toEqual({});
    await expect(during("/repo a", "pull", vi.fn().mockResolvedValue(3))).resolves.toBe(3);
  });
});
