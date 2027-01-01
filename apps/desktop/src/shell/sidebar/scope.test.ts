// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { newChatProject, scopedRepo } from "./scope";

const sections = [{ id: null, name: "", repos: [
  { id: "w1", label: "shop", threads: [{ id: "a" }], worktrees: [{ id: "w2", label: "fix", threads: [{ id: "b" }] }] },
  { id: "w3", label: "site", threads: [{ id: "c" }] },
] }] as unknown as AiChatRepoSection[];

describe("the project the sidebar is inside", () => {
  it("is found among the worktrees too, and none means all", () => {
    expect(scopedRepo(sections, "w2")).toMatchObject({ repo: { id: "w2" }, parent: { id: "w1" } });
    expect([scopedRepo(sections, ""), scopedRepo(sections, "gone")]).toEqual([null, null]);
  });

  it("a new chat starts in it, unless the open one is already there", () => {
    expect(newChatProject(sections, "w1", "c")).toBe("w1");
    expect(newChatProject(sections, "w1", null)).toBe("w1");
    // The open chat's own folder, worktree included, wins inside the project.
    expect(newChatProject(sections, "w1", "b")).toBeNull();
    expect(newChatProject(sections, "", "c")).toBeNull();
  });
});
