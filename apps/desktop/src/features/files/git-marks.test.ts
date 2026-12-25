import { expect, it, vi } from "vitest";
import type { GitStatus } from "@thock/ipc";
vi.mock("@thock/ipc", () => ({ ipc: {} }));
import { gitMarks } from "@thock/files/features/files/panel/git-marks";

const status = (part: Partial<GitStatus>) => ({ branch: "main", staged: [], unstaged: [], untracked: [], ...part }) as GitStatus;
const repo = (path: string, changed = 0) => ({ path, branch: "main", changed, untracked: 0 });

it("letters come from the status, and every folder above a change is marked", () => {
  const marks = gitMarks("/r", status({
    staged: [{ path: "a/new.ts", status: "added" }, { path: "moved.ts", status: "renamed" }],
    unstaged: [{ path: "a/new.ts", status: "modified" }, { path: "a/b/c.ts", status: "modified" }, { path: "old/gone.ts", status: "deleted" }],
    untracked: [{ path: "x.ts", status: "added" }, { path: "whole/", status: "added" }],
  }), { "/r": { "clean-now.ts": "modified" } }, { "/r": repo("/r", 5) });
  expect(marks.letters).toEqual({ "/r/a/new.ts": "A", "/r/moved.ts": "R", "/r/a/b/c.ts": "M", "/r/x.ts": "U" });
  expect([...marks.changedDirs].sort()).toEqual(["/r/a", "/r/a/b", "/r/old", "/r/whole"]);
});

it("inside a bigger repository the paths of the status mean something else: the colors of the tree are used", () => {
  const marks = gitMarks("/r/app", status({ unstaged: [{ path: "app/x.ts", status: "modified" }] }), {
    "/r/app/src": { "x.ts": "modified", "y.ts": "untracked" },
  }, {});
  expect(marks.letters).toEqual({ "/r/app/src/x.ts": "M", "/r/app/src/y.ts": "U" });
  expect([...marks.changedDirs]).toEqual(["/r/app/src"]);
});

it("a repository inside the project shows its own changes", () => {
  const marks = gitMarks("/r", status({}), { "/r/libs/kit": { "k.ts": "modified" } }, {
    "/r": repo("/r"), "/r/libs/kit": repo("/r/libs/kit", 1), "/r/libs/still": repo("/r/libs/still"),
  });
  expect(marks.letters).toEqual({ "/r/libs/kit/k.ts": "M" });
  expect([...marks.changedDirs].sort()).toEqual(["/r/libs", "/r/libs/kit"]);
});
