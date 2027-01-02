import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "@thock/ipc";

// Without the native side there is no folder to copy.
vi.mock("@thock/ipc/platform", async (original) => ({ ...(await original<object>()), isWeb: false }));

import { branchFor, sendInNewWorktree, useNewWorktree } from "@thock/chat/features/chat/new-worktree";
import { sessionKey, useChatStore, type ActiveSession } from "@thock/chat/features/chat/store";
import { useGitStore } from "@thock/git/features/git/store";
import { useWorktreeStore, type PendingCreation } from "@thock/git/features/worktree/store";

const project: Workspace = { id: "p", path: "/repo", name: "repo", lastOpenedAt: null, sortOrder: null, groupId: null };
const draft: ActiveSession = { engine: "codex", sessionId: null, workspacePath: "/repo" } as ActiveSession;
const busy: ActiveSession = { engine: "claude", sessionId: "s1", workspacePath: "/repo" } as ActiveSession;
const key = (chat: ActiveSession) => sessionKey(chat.engine, chat.sessionId, chat.workspacePath);
const t = ((text: string) => text) as never;

describe("a second chat on a project where one is at work", () => {
  let made: PendingCreation;
  const start = vi.fn((args: PendingCreation["args"]) => {
    made = { creationId: "c1", parentWorkspaceId: "p", parentPath: "/repo", branch: args.branch, stage: "validate", args, openSessionAfter: false };
    useWorktreeStore.setState({ pending: [made] });
    return "c1";
  });
  const error = vi.fn();
  const send = (chat = draft, deliver = vi.fn()) => ({ taken: sendInNewWorktree(chat, "Sistema il caffè, please", t, deliver), deliver });
  const settle = (next: Partial<PendingCreation> | null) => useWorktreeStore.setState({ pending: next ? [{ ...made, ...next }] : [] });

  beforeEach(() => {
    start.mockClear();
    error.mockClear();
    useNewWorktree.setState({ making: {} });
    useWorktreeStore.setState({ pending: [], start: start as never });
    useGitStore.setState({
      statusByWorkspace: { "/repo": { branch: "feat/x" } as never },
      branchesByWorkspace: { "/repo": [{ name: "main" }, { name: "origin/main" }] as never },
      loadBranches: async () => undefined as never,
    });
    useChatStore.setState({
      workspaces: [project], sessions: [], openTabs: [busy, draft], active: draft, streamingByKey: { [key(busy)]: true } as never,
      showSessionError: error as never,
      refreshWorkspaces: (async () => useChatStore.setState({ workspaces: [project, { ...project, id: "w", path: made.args.worktreePath, kind: "worktree", parentId: "p" }] })) as never,
    });
  });

  it("gets a copy of its own from the updated main, and only then is the message sent there", async () => {
    const { taken, deliver } = send();
    expect(taken).toBe(true);
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(start.mock.calls[0][0]).toMatchObject({ repoPath: "/repo", parentWorkspaceId: "p", baseRef: "origin/main", existingBranch: false });
    expect(deliver).not.toHaveBeenCalled();
    // Pressed again meanwhile: one copy, one message.
    expect(send().taken).toBe(true);
    settle(null);
    await vi.waitFor(() => expect(deliver).toHaveBeenCalledOnce());
    expect(deliver.mock.calls[0][0]).toMatchObject({ engine: "codex", sessionId: null, workspacePath: made.args.worktreePath });
    await vi.waitFor(() => expect(useNewWorktree.getState().making).toEqual({}));
    expect(start).toHaveBeenCalledOnce();
  });

  it("works in the folder when nobody else is at work, when it was already sent, or without git", () => {
    useChatStore.setState({ streamingByKey: {} });
    expect(send().taken).toBe(false);
    useChatStore.setState({ streamingByKey: { [key(busy)]: true } as never });
    expect(send(busy).taken).toBe(false);
    useGitStore.setState({ statusByWorkspace: {} });
    expect(send().taken).toBe(false);
    expect(start).not.toHaveBeenCalled();
  });

  it("does not send when the copy fails or is stopped, and can be tried again", async () => {
    for (const stage of ["failed", "canceled"] as const) {
      const { deliver } = send();
      await vi.waitFor(() => expect(useNewWorktree.getState().making["/repo"]).toBe("c1"));
      settle({ stage });
      await vi.waitFor(() => expect(useNewWorktree.getState().making).toEqual({}));
      expect(deliver).not.toHaveBeenCalled();
      expect(useWorktreeStore.getState().pending).toEqual([]);
    }
    expect(error).toHaveBeenCalledOnce();
  });

  it("does not send when the chat was closed meanwhile", async () => {
    const { deliver } = send();
    await vi.waitFor(() => expect(start).toHaveBeenCalled());
    useChatStore.setState({ openTabs: [busy] });
    settle(null);
    await vi.waitFor(() => expect(useNewWorktree.getState().making).toEqual({}));
    expect(deliver).not.toHaveBeenCalled();
  });

  it("names the branch after the message", () => {
    expect(branchFor("Sistema il caffè, please")).toMatch(/^sistema-il-caffe/);
    expect(branchFor("你好")).toMatch(/.-\w+$/);
  });
});
