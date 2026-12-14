import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import type { GitStatus, Workspace } from "@thock/ipc";

const gitStatusMock = vi.fn();
const gitBranchesMock = vi.fn();
const gitWorktreeListMock = vi.fn();
vi.mock("@thock/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc")>()),
  ipc: {
    gitStatus: (...args: unknown[]) => gitStatusMock(...args),
    gitBranches: (...args: unknown[]) => gitBranchesMock(...args),
    gitWorktreeList: (...args: unknown[]) => gitWorktreeListMock(...args),
  },
}));

import { useGitStore } from "@thock/git/features/git/store";
import { useWorktreeStore } from "@thock/git/features/worktree/store";
import { WorktreeCreateDialog } from "@thock/git/features/worktree/WorktreeCreateDialog";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PARENT = {
  id: "p1",
  path: "/repo/app",
  name: "app",
  lastOpenedAt: null,
  sortOrder: 0,
  groupId: null,
} as Workspace;

const BRANCHES = [
  { name: "main", isRemote: false },
  { name: "v1.0.9", isRemote: false },
  { name: "origin/main", isRemote: true },
];

function status(branch: string): GitStatus {
  return { branch, staged: [], unstaged: [], untracked: [] };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

let container: HTMLDivElement;
let root: Root;

// ModalShell renders through a portal into body, so queries must run on document.body.
// The base dropdown trigger is the only button with a git-branch icon in the
// "New branch" tab.
function baseTrigger(): HTMLButtonElement {
  const trigger = [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.querySelector(".lucide-git-branch") != null,
  );
  expect(trigger).toBeTruthy();
  return trigger!;
}

function row(text: string): HTMLButtonElement | null {
  return (
    [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === text,
    ) ?? null
  );
}

/** Open the dropdown with the keyboard: jsdom has no PointerEvent, so
 *  react-aria takes its test-only mouse fallback path, where synthesized mouse
 *  event sequences are flaky; the keydown/keyup path is stable. */
async function openBaseDropdown() {
  const trigger = baseTrigger();
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
}

function render() {
  act(() => {
    root.render(<WorktreeCreateDialog parent={PARENT} onClose={() => undefined} />);
  });
}

describe("WorktreeCreateDialog default base", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.setState({
      statusByWorkspace: {},
      branchesByWorkspace: {},
      fetchedAtByWorkspace: {},
      notRepoByWorkspace: {},
      errorByWorkspace: {},
    });
    useWorktreeStore.setState({ pending: [], prefs: { location: null, openSessionAfter: true } });
    gitBranchesMock.mockResolvedValue(BRANCHES);
    gitWorktreeListMock.mockResolvedValue([]);
    gitStatusMock.mockResolvedValue(status("v1.0.9"));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("defaults to the current branch, not the remote main", async () => {
    render();
    await act(async () => {});
    expect(gitStatusMock).toHaveBeenCalledWith(PARENT.path);
    expect(baseTrigger().textContent).toBe("v1.0.9");
  });

  it("defaults to origin/main when the current branch is main (local main may be behind)", async () => {
    gitStatusMock.mockResolvedValue(status("main"));
    render();
    await act(async () => {});
    expect(baseTrigger().textContent).toBe("origin/main");
  });

  it("follows the current branch when status arrives after the branch list", async () => {
    const pending = deferred<GitStatus>();
    gitStatusMock.mockReturnValue(pending.promise);
    render();
    // The branch list arrives first: no current branch yet, so fall back to the default order.
    await act(async () => {});
    expect(baseTrigger().textContent).toBe("origin/main");
    await act(async () => pending.resolve(status("v1.0.9")));
    expect(baseTrigger().textContent).toBe("v1.0.9");
  });

  it("a late status does not override a base picked by hand", async () => {
    const pending = deferred<GitStatus>();
    gitStatusMock.mockReturnValue(pending.promise);
    render();
    await act(async () => {});
    await openBaseDropdown();
    const main = row("main");
    expect(main).toBeTruthy();
    act(() => main!.click());
    expect(baseTrigger().textContent).toBe("main");
    await act(async () => pending.resolve(status("v1.0.9")));
    expect(baseTrigger().textContent).toBe("main");
    // Let react-aria's keyboard/focus state updates settle so they don't leak outside act.
    await act(async () => {});
  });
});
