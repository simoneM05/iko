import fc from "fast-check";
import { expect, it } from "vitest";
import type { GitFileEntry } from "@thock/ipc";
import { changedFiles, filterFiles } from "@thock/git/features/git/changed-files";

const base = { branch: "main", staged: [], unstaged: [], untracked: [] };

it("joins the staged and unstaged halves of a file", () => {
  const files = changedFiles({
    ...base,
    staged: [{ path: "b.ts", status: "modified", additions: 4, deletions: 1 }, { path: "new.ts", status: "added", additions: 9 }],
    unstaged: [{ path: "b.ts", status: "modified", additions: 2 }, { path: "new.ts", status: "modified", additions: 1 }],
    untracked: [{ path: "a.txt", status: "added" }],
  });
  expect(files).toEqual([
    { path: "a.txt", status: "added", additions: undefined, deletions: undefined, untracked: true, inWorktree: true, inIndex: false },
    { path: "b.ts", status: "modified", additions: 6, deletions: 1, untracked: false, inWorktree: true, inIndex: true },
    { path: "new.ts", status: "added", additions: 10, deletions: undefined, untracked: false, inWorktree: true, inIndex: true },
  ]);
});

it("a file only in the index has nothing to discard; deleted after staging, it is deleted", () => {
  const files = changedFiles({
    ...base,
    staged: [{ path: "a.ts", status: "modified" }, { path: "b.ts", status: "added" }],
    unstaged: [{ path: "b.ts", status: "deleted" }],
  });
  expect(files.map((f) => [f.path, f.status, f.inWorktree])).toEqual([["a.ts", "modified", false], ["b.ts", "deleted", true]]);
});

it("every path git lists is there once, in order", () => {
  const list = fc.uniqueArray(fc.constantFrom("a", "b", "c/d", "c/e", "é", "z"), { maxLength: 6 }).map((paths) => paths.map((path): GitFileEntry => ({ path, status: "modified" })));
  fc.assert(
    fc.property(list, list, list, (staged, unstaged, untracked) => {
      const paths = changedFiles({ ...base, staged, unstaged, untracked }).map((f) => f.path);
      expect(paths).toEqual([...new Set([...staged, ...unstaged, ...untracked].map((f) => f.path))].sort());
    }),
  );
});

it("the search finds part of a path, in any case", () => {
  const files = changedFiles({ ...base, staged: [{ path: "src/New.ts", status: "added" }], unstaged: [{ path: "src/a.ts", status: "modified" }] });
  const paths = (query: string) => filterFiles(files, query).map((f) => f.path);
  expect(paths(" NEW ")).toEqual(["src/New.ts"]);
  expect(paths("src/")).toEqual(["src/New.ts", "src/a.ts"]);
  expect(paths("zzz")).toEqual([]);
  expect(filterFiles(files, " ")).toBe(files);
});
