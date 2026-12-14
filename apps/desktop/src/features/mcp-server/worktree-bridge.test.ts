import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorktreeCreateProgress } from "@thock/ipc";

const createMock = vi.fn();
const removeMock = vi.fn();
vi.mock("@thock/ipc", () => ({
  ipc: {
    gitWorktreeCreate: (...args: unknown[]) => createMock(...args),
    gitWorktreeCreateCancel: vi.fn(async () => undefined),
    gitWorktreeRemove: (...args: unknown[]) => removeMock(...args),
    // The workspace-bridge projection is not exercised here (the chat store is
    // mocked), and worktree-bridge only takes pure functions via pr-input, so no
    // real ipc implementation is needed.
  },
  worktreeMetaOf: () => null,
}));

const listenMock = vi.fn();
vi.mock("@thock/ipc/transport", () => ({
  listen: (...args: unknown[]) => listenMock(...args),
}));

const refreshWorkspacesMock = vi.fn();
const removeWorkspaceMock = vi.fn(async () => {});
const setChatStateMock = vi.fn();
const chatState = () => ({
  workspaces: [
        { id: "ws-parent", path: "/repo/app", name: "app", lastOpenedAt: 1, sortOrder: null, groupId: null },
        { id: "ws-wt", path: "/repo/app-worktrees/pr-7-x", name: "pr-7-x", kind: "worktree", parentId: "ws-parent", lastOpenedAt: null, sortOrder: null, groupId: null },
      ],
      archivedWorkspaces: [],
      refreshWorkspaces: refreshWorkspacesMock,
      removeWorkspace: removeWorkspaceMock,
    });
vi.mock("@thock/chat/features/chat/store", () => ({
  useChatStore: {
    getState: () => chatState(),
    setState: (...args: unknown[]) => setChatStateMock(...args),
  },
}));
// Lo store dei worktree legge la sessione da @thock/workbench (collegato alla chat).
vi.mock("@thock/workbench/session", () => ({
  workbenchSession: () => chatState(),
  reportActionError: (message: string) => setChatStateMock({ actionError: message }),
}));

const terminalRemoveMock = vi.fn();
vi.mock("@thock/workbench/workspace-terminals", () => ({
  closeWorkspaceTerminals: (path: string) => terminalRemoveMock(path),
}));
vi.mock("@thock/i18n", () => ({ default: { t: (key: string) => key } }));

const { dismissCenterSurfacesMock } = vi.hoisted(() => ({ dismissCenterSurfacesMock: vi.fn() }));
vi.mock("@thock/workbench/features/chat/center-surfaces", () => ({
  dismissCenterSurfaces: dismissCenterSurfacesMock,
}));

// vi.mock is hoisted, so the static import gets the mocked version.
import { useWorktreeStore } from "@thock/git/features/worktree/store";
import { createMcpWorktree } from "./worktree-bridge";

const DEF = {
  repoPath: "/repo/app",
  parentWorkspaceId: "ws-parent",
  branch: "pr-1842-x",
  prNumber: 1842,
  prTitle: "Add worktree support",
  prUrl: "https://github.com/o/r/pull/1842",
};

function finish(stage: WorktreeCreateProgress["stage"], extra: Partial<WorktreeCreateProgress> = {}) {
  const id = useWorktreeStore.getState().pending.at(-1)!.creationId;
  useWorktreeStore.getState().applyProgress({ creationId: id, stage, ...extra });
}

describe("mcp worktree bridge", () => {
  beforeEach(() => {
    localStorage.clear();
    useWorktreeStore.setState({
      pending: [],
      prefs: { location: null, openSessionAfter: true },
    });
    createMock.mockReset().mockResolvedValue(undefined);
    listenMock.mockReset().mockResolvedValue(() => {});
    refreshWorkspacesMock.mockReset().mockResolvedValue(undefined);
    dismissCenterSurfacesMock.mockReset();
  });

  it("starts the host pipeline with the default layout and resolves on done", async () => {
    const pending = createMcpWorktree("git-tasks", DEF);
    const rows = useWorktreeStore.getState().pending;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      branch: "pr-1842-x",
      parentWorkspaceId: "ws-parent",
      args: {
        repoPath: "/repo/app",
        worktreePath: "/repo/app-worktrees/pr-1842-x",
        prNumber: 1842,
        prTitle: "Add worktree support",
        prUrl: "https://github.com/o/r/pull/1842",
      },
      // A plugin-created worktree opens no empty host session: the plugin's own agent turn owns the session.
      openSessionAfter: false,
    });
    finish("done");
    await expect(pending).resolves.toEqual({ worktreePath: "/repo/app-worktrees/pr-1842-x" });
  });

  it("rejects with kind-prefixed message on failure and keeps the retry row", async () => {
    const pending = createMcpWorktree("git-tasks", DEF);
    finish("failed", { errorKind: "pr_not_found", error: "remote ref not found" });
    await expect(pending).rejects.toThrow(/^pr_not_found: remote ref not found$/);
    // The failed row stays in the sidebar (existing host semantics): the user can retry, and the plugin shows the same reason on its task bar.
    expect(useWorktreeStore.getState().pending).toHaveLength(1);
  });

  it("rejects as canceled when the user cancels the sidebar row", async () => {
    const pending = createMcpWorktree("git-tasks", DEF);
    finish("canceled");
    await expect(pending).rejects.toThrow(/^canceled$/);
  });

  it("rejects before touching the pipeline when the parent workspace is unknown", async () => {
    await expect(
      createMcpWorktree("git-tasks", { ...DEF, parentWorkspaceId: "missing" }),
    ).rejects.toThrow(/unknown parent workspace missing/);
    expect(useWorktreeStore.getState().pending).toHaveLength(0);
  });

  it("rejects empty branch / repoPath synchronously-ish without IPC", async () => {
    await expect(createMcpWorktree("git-tasks", { ...DEF, branch: "  " })).rejects.toThrow(
      /empty branch/,
    );
    await expect(createMcpWorktree("git-tasks", { ...DEF, repoPath: "" })).rejects.toThrow(
      /empty repoPath/,
    );
    expect(createMock).not.toHaveBeenCalled();
  });
});
