import { describe, expect, it } from "vitest";
import type { MessageSearchHit } from "@thock/ipc";
import type { AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { hitPlace, searchNear } from "./use-shell-commands";

const sections: AiChatRepoSection[] = [{
  id: null,
  name: "",
  repos: [
    { label: "app", path: "/ws/app", threads: [], worktrees: [{ label: "feature", path: "/wt/feature", threads: [] }] },
    { label: "site", path: "/ws/site", threads: [] },
  ],
}];
const at = (workspacePath: string, sessionId: string | null = "s") => ({ engine: "claude", sessionId, workspacePath });
const hit = (workspacePath: string, workspaceName: string | null = null) => ({ workspacePath, workspaceName }) as MessageSearchHit;

describe("message search place", () => {
  it("counts a project's subfolders and worktrees as the same project", () => {
    const paths = ["/ws/app", "/wt/feature"];
    expect(searchNear(at("/ws/app/api"), sections)).toEqual({ engine: "claude", sessionId: "s", paths });
    expect(searchNear(at("/wt/feature"), sections).paths).toEqual(paths);
    expect(searchNear(at("/ws/site", null), sections)).toEqual({ engine: "claude", sessionId: undefined, paths: ["/ws/site"] });
  });
  it("falls back to the folder alone, or to nowhere", () => {
    expect(searchNear(at("/elsewhere"), sections).paths).toEqual(["/elsewhere"]);
    expect(searchNear(null, sections)).toEqual({ paths: [] });
  });
  it("names a hit's place as the sidebar does", () => {
    expect(hitPlace(hit("/ws/app/api"), sections)).toBe("app · api");
    expect(hitPlace(hit("/old"), sections)).toBe("/old");
    expect(hitPlace(hit("/old", "Old"), sections)).toBe("Old");
  });
});
