import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import i18n from "@thock/i18n";
import type { PendingCreation } from "@thock/git/features/worktree/store";
import { WorktreeProgressRow } from "@thock/git/features/worktree/WorktreeProgressRow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function failed(over: Partial<PendingCreation>): PendingCreation {
  return {
    creationId: "c1",
    parentWorkspaceId: "w1",
    parentPath: "/repo",
    branch: "feat",
    stage: "failed",
    args: {
      repoPath: "/repo",
      parentWorkspaceId: "w1",
      branch: "feat",
      worktreePath: "/repo-worktrees/feat",
      baseRef: null,
      prNumber: null,
      prTitle: null,
      prUrl: null,
      existingBranch: false,
    },
    openSessionAfter: false,
    ...over,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it("shows why a repository that exists could not be opened", () => {
  const cause = "GIT_UNSAFE_REPO:repository path '/repo' is not owned by current user";
  act(() => root.render(<WorktreeProgressRow pending={failed({ errorKind: "repo_open_failed", error: cause })} />));

  const text = container.querySelector('[role="alert"]')!.textContent!;
  expect(text).toContain("ownership is not trusted");
  expect(text).not.toContain("is not a git repository");
  expect(text).not.toContain("GIT_UNSAFE_REPO");
  // The row truncates to one line; the full reason stays readable on hover.
  const line = container.querySelector<HTMLElement>("span[title]")!;
  expect(line.title).toContain("safe.directory");
});

it("keeps the not-a-repository wording for a plain directory", () => {
  act(() => root.render(<WorktreeProgressRow pending={failed({ errorKind: "not_a_repo", error: "/repo is not a git repository" })} />));

  expect(container.querySelector('[role="alert"]')!.textContent).toContain("Current workspace is not a git repository");
});
