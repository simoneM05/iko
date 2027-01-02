import { describe, expect, it } from "vitest";
import type { SessionMeta, Workspace, WorktreeInfo } from "@thock/ipc";
import { worksOf } from "@thock/chat/features/chat/use-works";
import { projectPlaces } from "@thock/workbench/project-places";

const session = (sessionId: string, workspacePath: string, more: Partial<SessionMeta> = {}): SessionMeta => ({
  engine: "claude", sessionId, workspacePath, filePath: "", fileSize: 0, fileMtimeMs: 0, title: sessionId, preview: "", createdAt: 0, updatedAt: 0, messageCount: 1, pinned: false, customTitle: null, ...more,
});
const project: Workspace = { id: "p", path: "/repo", name: "repo", lastOpenedAt: null, sortOrder: null, groupId: null };
const listed: Workspace = { ...project, id: "w", path: "/wt/a", name: "a", kind: "worktree", parentId: "p" };
const tree = (path: string, branch: string | null, more: Partial<WorktreeInfo> = {}): WorktreeInfo => ({ path, branch, head: "abc", isMain: false, locked: false, prunable: false, ...more });
const PULL = "https://github.com/o/r/pull/12";

describe("who works where, for the Git page", () => {
  const works = (sessions: SessionMeta[], streaming: string[] = [], agents = {}) =>
    worksOf({ sessions, workspaces: [project, listed], agents, streaming: new Set(streaming), untitled: "Untitled" });

  it("names one chat for each folder: the one at work, then the last used", () => {
    const two = [session("old", "/repo", { updatedAt: 1 }), session("new", "/repo", { updatedAt: 2 })];
    expect(works(two)).toMatchObject([{ path: "/repo", title: "new", working: false }]);
    expect(works(two, ["claude/old"])).toMatchObject([{ path: "/repo", title: "old", working: true }]);
    expect(works([...two].reverse(), ["claude/old"])).toMatchObject([{ title: "old" }]);
  });

  it("follows an agent that went to another worktree", () => {
    expect(works([session("a", "/repo", { engine: "codex", pullUrl: PULL })], [], { "codex/a": { path: "/wt/b", branch: "b" } }))
      .toMatchObject([{ path: "/wt/b", engine: "codex", pull: 12 }]);
  });

  it("gives a pull request only to a folder that keeps its branch", () => {
    expect(works([session("a", "/repo", { pullUrl: PULL })])[0]!.pull).toBeUndefined();
    expect(works([session("a", "/wt/a", { pullUrl: PULL })])[0]!.pull).toBe(12);
  });
});

describe("the folders of the projects", () => {
  it("lists every worktree once, also those only git knows", () => {
    const places = projectPlaces([project, listed], { "/repo": [tree("/repo", "main", { isMain: true }), tree("/wt/a", "feat/a"), tree("/wt/b", "feat/b", { prunable: true })] });
    expect(places.map(({ path, name, worktree, listed, missing }) => [path, name, worktree, listed, missing])).toEqual([
      ["/repo", "repo", false, true, false],
      ["/wt/a", "feat/a", true, true, false],
      ["/wt/b", expect.stringContaining("b"), true, false, true],
    ]);
    expect(places.every((place) => place.project === "/repo")).toBe(true);
  });

  it("shows a project before git has answered", () => {
    expect(projectPlaces([project, listed], {}).map((place) => place.name)).toEqual(["repo", "a"]);
  });
});
