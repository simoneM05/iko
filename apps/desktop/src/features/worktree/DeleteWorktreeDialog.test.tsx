import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import type { Workspace } from "@thock/ipc";
import { useChatStore } from "@thock/chat/features/chat/store";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";
import { useWorktreeStore } from "@thock/git/features/worktree/store";

const gitStatusMock = vi.fn();
const gitBranchMergedMock = vi.fn();
const gitWorktreeListMock = vi.fn();
const gitWorktreeRemoveMock = vi.fn();
const removeWorkspaceMock = vi.fn(async () => {});
vi.mock("@thock/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc")>()),
  ipc: {
    gitStatus: (...args: unknown[]) => gitStatusMock(...args),
    gitBranchMerged: (...args: unknown[]) => gitBranchMergedMock(...args),
    gitWorktreeList: (...args: unknown[]) => gitWorktreeListMock(...args),
    gitWorktreeRemove: (...args: unknown[]) => gitWorktreeRemoveMock(...args),
  },
}));

import { DeleteWorktreeDialog } from "@thock/git/features/worktree/DeleteWorktreeDialog";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PARENT: Workspace = {
  id: "p1",
  path: "/repo/app",
  name: "app",
  lastOpenedAt: null,
  sortOrder: 0,
  groupId: null,
} as Workspace;

const WT: Workspace = {
  id: "wt1",
  path: "/repo/app-worktrees/pr-1842",
  name: "pr-1842",
  lastOpenedAt: null,
  sortOrder: 1,
  groupId: null,
  kind: "worktree",
  parentId: "p1",
  meta: { worktree: { branch: "pr-1842-fix", baseRef: "main" } },
} as Workspace;

let container: HTMLDivElement;
let root: Root;
let closed: boolean;

function render(workspace: Workspace = WT) {
  closed = false;
  act(() => {
    root.render(<DeleteWorktreeDialog workspace={workspace} onClose={() => (closed = true)} />);
  });
}

// ModalShell renders through a portal into body, so queries must run on document.body.
function button(text: string): HTMLButtonElement | null {
  return [...document.body.querySelectorAll("button")].find((b) => b.textContent?.includes(text)) ?? null;
}

function bodyText(): string {
  return document.body.textContent ?? "";
}

/** A real mouse press: react-aria's checkbox label only toggles on a mouse
 *  press; a bare click() or a detail=0 event is treated as a virtual click and
 *  let through, so pass detail=1. */
async function press(el: Element) {
  await act(async () => {
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, button: 0 }));
    }
  });
}

describe("DeleteWorktreeDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useChatStore.setState({ workspaces: [PARENT, WT], openTabs: [], streamingByKey: {} });
    useTerminalStore.setState({ tabsByWorkspace: {} });
    useWorktreeStore.setState({ lockedPaths: {}, missingPaths: {} });
    gitStatusMock.mockResolvedValue({
      branch: "pr-1842-fix",
      ahead: 1,
      staged: [{ path: "src/session.rs", status: "M" }],
      unstaged: [{ path: "README.md", status: "M" }],
      untracked: [],
    });
    gitBranchMergedMock.mockResolvedValue(false);
    gitWorktreeListMock.mockResolvedValue([
      { path: WT.path, branch: "pr-1842-fix", head: "aaa", isMain: false, locked: false, prunable: false },
    ]);
    gitWorktreeRemoveMock.mockResolvedValue({ orphanDirectory: false, branchDeleted: false });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    removeWorkspaceMock.mockClear();
  });

  it("preflight shows the uncommitted / unpushed / unmerged warnings", async () => {
    render();
    await act(async () => {});
    const text = bodyText();
    expect(text).toContain("2 files have uncommitted changes");
    expect(text).toContain("1 commits have not been pushed");
    expect(text).toContain("not merged into main");
    expect(gitStatusMock).toHaveBeenCalledWith(WT.path);
    expect(gitBranchMergedMock).toHaveBeenCalledWith(PARENT.path, "pr-1842-fix", "main");
  });

  it("the delete button does not take the initial focus, so Enter cannot confirm", async () => {
    gitStatusMock.mockResolvedValue({ branch: "b", staged: [], unstaged: [], untracked: [] });
    render();
    await act(async () => {});
    const submit = button("Delete Worktree")!;
    expect(submit.disabled).toBe(false);
    expect(document.activeElement).not.toBe(submit);
  });

  it("shows only the safe notice when everything is clean", async () => {
    gitStatusMock.mockResolvedValue({ branch: "b", staged: [], unstaged: [], untracked: [] });
    gitBranchMergedMock.mockResolvedValue(true);
    render();
    await act(async () => {});
    const text = bodyText();
    expect(text).toContain("No uncommitted or unpushed changes");
    // None of the three warning rows appear (the branch checkbox hint itself says
    // "not merged", so don't assert on that word bluntly).
    expect(text).not.toContain("have uncommitted changes");
    expect(text).not.toContain("have not been pushed");
    expect(text).not.toContain("Branch pr-1842-fix is not merged");
  });

  it("a locked worktree disables submit and explains why", async () => {
    gitWorktreeListMock.mockResolvedValue([
      { path: WT.path, branch: "b", head: "aaa", isMain: false, locked: true, lockReason: "out on loan", prunable: false },
    ]);
    render();
    await act(async () => {});
    expect(bodyText()).toContain("out on loan");
    const submit = button("Delete Worktree")!;
    expect(submit.disabled).toBe(true);
  });

  it("checking delete-branch upgrades the button label; submit deletes in the background and closes at once", async () => {
    useChatStore.setState({ removeWorkspace: removeWorkspaceMock } as never);
    render();
    await act(async () => {});
    expect(button("Delete Worktree and branch")).toBeNull();

    const checkbox = document.body.querySelector('input[type="checkbox"]') ??
      document.body.querySelector("[role=checkbox]");
    expect(checkbox).not.toBeNull();
    await act(async () => {
      (checkbox as HTMLElement).click();
    });
    const submit = button("Delete Worktree and branch")!;
    expect(submit.disabled).toBe(false);

    await act(async () => {
      submit.click();
    });
    // Closes immediately: the background remove finishes asynchronously, but the dialog is already closed.
    expect(closed).toBe(true);
    await vi.waitFor(() => expect(gitWorktreeRemoveMock).toHaveBeenCalledWith(
      PARENT.path,
      WT.path,
      "pr-1842-fix",
      true,
    ));
  });

  it("clicking the hint under the delete-branch option also toggles it; the hint is the description, not the name", async () => {
    render();
    await act(async () => {});
    const hint = [...document.body.querySelectorAll("span")].find(
      (el) => el.textContent === "A branch not merged into main cannot be recovered once deleted; unchecked keeps the branch in the repository",
    );
    expect(hint).toBeDefined();
    const input = document.body.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(input.getAttribute("aria-describedby")).toBe(hint!.id);
    const name = document.getElementById(input.getAttribute("aria-labelledby") ?? "");
    expect(name?.textContent).toBe("Also delete local branch pr-1842-fix");

    await press(hint!);
    expect(input.checked).toBe(true);
    expect(button("Delete Worktree and branch")).not.toBeNull();

    await press(hint!);
    expect(input.checked).toBe(false);
    expect(button("Delete Worktree and branch")).toBeNull();
  });

  it("falls back to removing the registration only (no git) when the parent workspace is missing", async () => {
    useChatStore.setState({ workspaces: [WT] });
    // removeWorkspace goes through the chat store's real action → ipc.removeWorkspace;
    // swap in a spy here to verify "registration removed only, no git calls".
    useChatStore.setState({ removeWorkspace: removeWorkspaceMock } as never);
    render();
    await act(async () => {});
    expect(bodyText()).toContain("the main repository cannot be located");
    const submit = button("Remove registration")!;
    await act(async () => {
      submit.click();
    });
    await vi.waitFor(() => expect(closed).toBe(true));
    expect(gitWorktreeRemoveMock).not.toHaveBeenCalled();
    expect(removeWorkspaceMock).toHaveBeenCalledWith(WT.id);
  });
});
