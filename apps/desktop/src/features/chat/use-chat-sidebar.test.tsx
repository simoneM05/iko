import { act, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { copyText } from "@thock/ipc/clipboard";
import type { AiChatRepo } from "@thock/chat/components/application/ai-chat/ai-chat-sidebar";
import { ipc, type SessionMeta, type Workspace } from "@thock/ipc";
import { useFilesStore } from "@thock/files/features/files/store";
import { useGitStore } from "@thock/git/features/git/store";
import { focusComposerWhenVisible } from "@thock/chat/features/chat/focus-composer";
import { useChatStore } from "@thock/chat/features/chat/store";
import { UNBOUND_DRAFT_KEY } from "@thock/chat/features/chat/store/persistence";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";
import { sessionFileLocation, useChatSidebar } from "@thock/chat/features/chat/use-chat-sidebar";
import { resetUiPrefsCache, setUiPref } from "@thock/ui/kit/ui-prefs";
// Namespace import: vi.mocked needs property access; a named import would throw.
import * as platform from "@thock/ipc/platform";

vi.mock("@thock/ipc/clipboard", () => ({ copyText: vi.fn(async () => true) }));

vi.mock("@thock/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc")>()),
  ipc: {
    getAppSettings: vi.fn(async () => ({})),
    updateAppSettings: vi.fn(async () => {}),
    // With no workspace, handleAddWorkspace takes this path: register the directory + reload the list.
    addWorkspace: vi.fn(async () => {}),
    listWorkspaces: vi.fn(async () => []),
    setWorkspacePinned: vi.fn(async () => {}),
    revealInFileManager: vi.fn(async () => {}),

  
  },
}));
vi.mock("@thock/ipc/events", () => ({
  listenEngineEvents: vi.fn(async () => () => {}),
  listenSessionsChanged: vi.fn(async () => () => {}),
}));
// Spread the real module, then override: `isWeb` really lives in transport and
// is re-exported by platform. Mocking the whole module wipes its other exports
// (isWeb included); handleAddWorkspace reads isWeb on its first line, so it
// would throw, get swallowed by its own try/catch, and the test would wrongly
// conclude "addWorkspace was not called".
vi.mock("@thock/ipc/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc/platform")>()),
  isWeb: false,
  pickDirectories: vi.fn(async () => []),
}));
// The focus helper has its own rAF retry window; unit tests only care about semantics.
vi.mock("@thock/chat/features/chat/focus-composer", () => ({ focusComposerWhenVisible: vi.fn() }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const WS: Workspace = {
  id: "w1",
  path: "/ws/a",
  name: "a",
  sortOrder: 0,
  groupId: null,
} as Workspace;

const SESSION: SessionMeta = {
  engine: "codex",
  sessionId: "s-1",
  workspacePath: "/ws/a",
  filePath: "/local/s-1.jsonl",
  fileSize: 1,
  fileMtimeMs: 1,
  title: "local",
  preview: "",
  createdAt: null,
  updatedAt: 1,
  messageCount: 1,
  pinned: false,
  customTitle: null,
};

let container: HTMLDivElement;
let root: Root;
let captured: AiChatRepo[];
let sidebar: ReturnType<typeof useChatSidebar>;

function Harness() {
  const streaming = useChatStore((s) => s.streamingByKey["codex/s-1"] === true);
  const retrying = useChatStore((s) => s.retryingByKey["codex/s-1"] === true);
  sidebar = useChatSidebar({
    sessionById: new Map(),
    threadStreaming: [streaming],
    threadRetrying: [retrying],
    collapseSidebarOnMobile: () => {},
    composerInputRef: { current: null },
    setDialog: () => {},
  });
  captured = sidebar.repos;
  return null;
}

describe("useChatSidebar repo mapping", () => {
  beforeEach(async () => {
    useChatStore.setState({
      workspaces: [WS],
      sessions: [SESSION],
      openTabs: [],
      threadLimit: 7,
      workspaceGroups: [],
      workspaceAliases: {},
      archivedWorkspaces: [],
      retryingByKey: {},
      streamingByKey: {},
      bySession: {},
      unseen: {},
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<Harness />);
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("threadLimit is passed through to the repo (pagination collapse relies on it; dropping it breaks the setting)", () => {
    expect(captured).toHaveLength(1);
    expect(captured[0]?.threadLimit).toBe(7);
    expect(captured[0]?.threads.map((t) => t.id)).toEqual(["codex/s-1"]);
  });

  it("hides sessions with only an init record, restores them by full ID after the first message, without touching the index", async () => {
    const empty = { ...SESSION, sessionId: "01a2682f-f99d", title: "", messageCount: 0 };
    const other = { ...empty, sessionId: "01a2682f-ce41", title: "  " };
    const sessions = [empty, other, SESSION];
    await act(async () => useChatStore.setState({ sessions }));
    expect(captured[0].threads.map((thread) => thread.id)).toEqual(["codex/s-1"]);
    expect(useChatStore.getState().sessions).toBe(sessions);

    await act(async () => useChatStore.setState({
      sessions: [empty, { ...other, messageCount: 1, updatedAt: 2 }],
    }));
    expect(captured[0].threads).toMatchObject([{ id: "codex/01a2682f-ce41", label: "Untitled session" }]);
    await act(async () => useChatStore.setState({
      sessions: [{ ...empty, messageCount: 1, title: "First message" }, { ...other, messageCount: 1, customTitle: "Named by hand" }],
    }));
    expect(captured[0].threads.map((thread) => thread.label)).toEqual(["First message", "Named by hand"]);
  });

  it("with a zero index count, keeps pinned items, named branches and sessions with a preview", async () => {
    const empty = { ...SESSION, messageCount: 0, title: "" };
    await act(async () => useChatStore.setState({
      sessions: [
        { ...empty, sessionId: "pin", pinned: true },
        { ...empty, sessionId: "branch", customTitle: "Dev (fork #1)" },
        { ...empty, sessionId: "reply", preview: "Already replied" },
      ],
    }));
    expect(captured[0].threads).toMatchObject([
      { id: "codex/pin", label: "Untitled session" },
      { id: "codex/branch", label: "Dev (fork #1)" },
      { id: "codex/reply", label: "Untitled session" },
    ]);
  });

  it("a session with messages in memory does not disappear when the first send, its end and a rescan interleave", async () => {
    const empty = { ...SESSION, messageCount: 0, title: "" };
    const key = "codex/s-1";
    await act(async () => useChatStore.setState({
      sessions: [empty], streamingByKey: { [key]: true },
    }));
    expect(captured[0].threads).toMatchObject([{ id: key, streaming: true }]);
    await act(async () => useChatStore.setState({
      streamingByKey: {},
      bySession: { [key]: { ...EMPTY_SESSION, messages: [{ seq: 1, role: "user", text: "hello", ts: null }] } },
    }));
    expect(captured[0].threads).toMatchObject([{ id: key, streaming: false }]);
    await act(async () => useChatStore.setState({
      sessions: [SESSION], bySession: {},
    }));
    expect(captured[0].threads).toMatchObject([{ id: key, label: SESSION.title }]);
  });

  it("untitled sessions follow the language; a real title is kept even when it matches the ID prefix", async () => {
    const original = i18n.language;
    const named = { ...SESSION, sessionId: "01a2682f-f99d", title: "01a2682f" };
    await act(async () => useChatStore.setState({ sessions: [named, { ...SESSION, title: " " }] }));
    try {
      for (const [language, fallback] of [["it", "Sessione senza titolo"], ["en", "Untitled session"]]) {
        await act(async () => { await i18n.changeLanguage(language); });
        expect(captured[0].threads.map((thread) => thread.label)).toEqual([named.title, fallback]);
      }
    } finally {
      await act(async () => { await i18n.changeLanguage(original); });
    }
  });

  it("sorts pinned workspaces before regular ones only within their own group", async () => {
    await act(async () => {
      useChatStore.setState({
        workspaces: [
          { ...WS, id: "a", pinned: false, groupId: null },
          { ...WS, id: "b", pinned: true, groupId: "g" },
          { ...WS, id: "c", pinned: false, groupId: "g" },
          { ...WS, id: "d", pinned: true, groupId: null },
        ],
        workspaceGroups: [{ id: "g", name: "Divisions", sortOrder: 0 }],
      });
    });
    expect(sidebar.sections?.map((section) => section.repos.map((repo) => repo.id))).toEqual([
      ["d", "a"],
      ["b", "c"],
    ]);
    expect(sidebar.sections?.[0]?.repos[0]?.defaultOpen).toBe(true);
    expect(sidebar.sections?.[1]?.repos[0]?.defaultOpen).toBe(false);
  });

  it("without custom groups, pinned items sit at the top of the workspace list", async () => {
    await act(async () => {
      useChatStore.setState({
        workspaces: [{ ...WS, id: "a", pinned: false }, { ...WS, id: "b", pinned: true }],
      });
    });
    expect(sidebar.sections).toBeUndefined();
    expect(captured.map((repo) => repo.id)).toEqual(["b", "a"]);
  });

  it("lists projects by last message, or as arranged when that is chosen", async () => {
    resetUiPrefsCache();
    await act(async () => {
      useChatStore.setState({
        workspaces: [{ ...WS, id: "a", path: "/ws/a" }, { ...WS, id: "b", path: "/ws/b" }],
        sessions: [{ ...SESSION, updatedAt: 5 }, { ...SESSION, sessionId: "s-2", workspacePath: "/ws/b/api", updatedAt: 9 }],
      });
    });
    expect(captured.map((repo) => repo.id)).toEqual(["b", "a"]);
    expect(captured[0]?.threads[0]).toMatchObject({ folder: "api", updatedAt: 9 });
    await act(async () => setUiPref("projectOrder", "manual"));
    expect(captured.map((repo) => repo.id)).toEqual(["a", "b"]);
    localStorage.clear();
    resetUiPrefsCache();
  });

  it("restores the previous state and shows an error when the pin write and the refresh both fail", async () => {
    vi.mocked(ipc.setWorkspacePinned).mockRejectedValueOnce(new Error("write failed"));
    vi.mocked(ipc.listWorkspaces).mockRejectedValueOnce(new Error("refresh failed"));
    await act(async () => {
      await useChatStore.getState().setWorkspacePinned(WS.id, true);
    });
    expect(useChatStore.getState().workspaces[0]?.pinned).toBe(false);
    expect(useChatStore.getState().actionError).toBe(
      i18n.t("chat.pinWorkspaceFailed", { message: "write failed" }),
    );
  });

  it("a pending new chat appears at the top of its workspace thread list", async () => {
    await act(async () => {
      useChatStore.setState({
        openTabs: [{ engine: "codex", sessionId: null, workspacePath: "/ws/a" }],
        active: { engine: "codex", sessionId: null, workspacePath: "/ws/a" },
      });
    });
    expect(captured[0]?.threads.map((thread) => thread.id)).toEqual([
      "new:codex:/ws/a",
      "codex/s-1",
    ]);
    expect(captured[0]?.threads[0]).toMatchObject({
      label: "New conversation",
      isDraft: true,
      engine: "codex",
    });
  });

  it("worktree child workspaces nest under the parent row, labelled by branch name with PR metadata", async () => {
    const WT = {
      id: "wt1",
      path: "/ws/a-worktrees/pr-1842",
      name: "pr-1842",
      lastOpenedAt: null,
      sortOrder: 1,
      groupId: null,
      kind: "worktree",
      parentId: "w1",
      meta: { worktree: { branch: "pr-1842-fix-crash", prNumber: 1842 } },
    } as Workspace;
    await act(async () => {
      useChatStore.setState({
        workspaces: [WS, WT],
        sessions: [
          SESSION,
          { ...SESSION, sessionId: "s-wt", workspacePath: WT.path },
          { ...SESSION, sessionId: "empty-wt", workspacePath: WT.path, title: "", messageCount: 0 },
        ],
      });
    });
    // Only the parent row stays top level; the child row and its sessions go into worktrees.
    expect(captured.map((r) => r.id)).toEqual(["w1"]);
    const child = captured[0]?.worktrees?.[0];
    expect(child).toMatchObject({
      id: "wt1",
      path: WT.path,
      label: "pr-1842-fix-crash",
      originalLabel: "pr-1842",
      worktree: { branch: "pr-1842-fix-crash", prNumber: 1842 },
    });
    expect(child?.threads.map((t) => t.id)).toEqual(["codex/s-wt"]);
  });

  it("a worktree falls back to a regular top-level row when its parent row is not visible (archived/removed)", async () => {
    const WT = {
      id: "wt1",
      path: "/ws/a-worktrees/pr-1842",
      name: "pr-1842",
      lastOpenedAt: null,
      sortOrder: 1,
      groupId: null,
      kind: "worktree",
      parentId: "w1",
      meta: { worktree: { branch: "pr-1842-fix-crash" } },
    } as Workspace;
    await act(async () => {
      useChatStore.setState({
        workspaces: [WS, WT],
        archivedWorkspaces: ["w1"],
      });
    });
    expect(captured.map((r) => r.id)).toEqual(["wt1"]);
    expect(captured[0]?.worktrees).toBeUndefined();
    expect(captured[0]?.label).toBe("pr-1842-fix-crash");
  });

  it("maps retrying state to the matching sidebar thread", async () => {
    await act(async () => {
      useChatStore.setState({
        streamingByKey: { "codex/s-1": true },
        retryingByKey: { "codex/s-1": true },
      });
    });

    expect(captured[0]?.threads[0]).toMatchObject({
      streaming: true,
      retrying: true,
    });
  });
});

/**
 * Center surfaces are mutually exclusive: session entry points must switch the
 * center area back to the conversation from other surfaces (plugin hub, plugin
 * tabs, files, diffs); otherwise the session is created/selected while the
 * screen stays where it was.
 */
describe("session entry points switch back to the conversation center surface", () => {
  beforeEach(async () => {
    useChatStore.setState({
      activeEngine: "codex",
      workspaces: [WS],
      sessions: [SESSION],
      openTabs: [],
      active: null,
      unseen: {},
    });
    useFilesStore.setState({ activeFilePath: "/ws/a/x.ts" });
    useGitStore.setState({
      diffView: { workspacePath: "/ws/a", target: { file: "x.ts", staged: false } },
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<Harness />);
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    useFilesStore.setState({ activeFilePath: null });
    useGitStore.setState({ diffView: null });
  });

  function expectOnlyChatLeft() {
    expect(useFilesStore.getState().activeFilePath).toBeNull();
    expect(useGitStore.getState().diffView).toBeNull();
  }

  it("new session (sidebar/+ and the shortcut share one entry point) switches back to the conversation", async () => {
    await act(async () => {
      sidebar.handleNewSession();
    });
    expectOnlyChatLeft();
    expect(useChatStore.getState().active).toEqual({
      engine: "codex",
      sessionId: null,
      workspacePath: "/ws/a",
    });
  });

  it("the workspace row's + also switches back to the conversation", async () => {
    await act(async () => {
      sidebar.handleNewSessionInWorkspace("w1");
    });
    expectOnlyChatLeft();
    expect(useChatStore.getState().active).toMatchObject({ sessionId: null, workspacePath: "/ws/a" });
  });

  it("clicking a session thread switches back to the conversation (drafts go through focusTab)", async () => {
    await act(async () => {
      sidebar.handleThreadSelect("new:codex:/ws/a");
    });
    expectOnlyChatLeft();
  });

  it("clicking a chat puts the cursor in its composer, from another field too", async () => {
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    vi.mocked(focusComposerWhenVisible).mockClear();
    await act(async () => {
      sidebar.handleThreadSelect("new:codex:/ws/a");
    });
    expect(document.activeElement).not.toBe(field);
    expect(focusComposerWhenVisible).toHaveBeenCalledOnce();
    field.remove();
  });
});

/**
 * "New session" on first launch (zero workspaces): the user clicked "new
 * session", so after picking a directory the session must open too. Only
 * registering the directory would leave the composer unusable with no hint of
 * the missing step. Matches the existing pattern after a worktree is created
 * (worktree/store.ts's
 * refreshWorkspaces().then(startNewChat)).
 */
describe("new session on first launch without workspaces", () => {
  beforeEach(async () => {
    useChatStore.setState({
      activeEngine: "codex",
      workspaces: [],
      sessions: [],
      openTabs: [],
      active: null,
      unseen: {},
      actionError: null,
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<Harness />);
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.mocked(platform.pickDirectories).mockResolvedValue([]);
    vi.restoreAllMocks();
  });

  it("opens a pending session right after picking a directory instead of stopping at 'workspace registered'", async () => {
    const picked = "/ws/picked";
    vi.mocked(platform.pickDirectories).mockResolvedValue([picked]);
    // Assert at the IPC boundary instead of spying on the store's addWorkspaces:
    // the hook captures the store action reference in a closure at render time,
    // so a later vi.spyOn replacing the property leaves the hook on the old
    // reference (spy always at 0 calls). To test "the directory really got
    // registered", check the IPC it ends up calling.
    vi.mocked(ipc.addWorkspace).mockClear();

    await act(async () => {
      sidebar.handleNewSession();
      // The directory picker is an async chain: wait for addWorkspaces and the session opening after it.
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(platform.pickDirectories).toHaveBeenCalled();
    expect(ipc.addWorkspace).toHaveBeenCalledWith(picked);
    expect(useChatStore.getState().active).toEqual({
      engine: "codex",
      sessionId: null,
      workspacePath: picked,
    });
    expect(useChatStore.getState().openTabs).toEqual([
      { engine: "codex", sessionId: null, workspacePath: picked },
    ]);
  });

  it("registers every folder of a multi-select and opens the session in the first one", async () => {
    // "Add workspace" supports picking several directories at once: the dialog
    // returns N paths, each is registered, and the first one registered
    // successfully hosts the pending session from "New session".
    vi.mocked(platform.pickDirectories).mockResolvedValue(["/ws/one", "/ws/two"]);
    vi.mocked(ipc.addWorkspace).mockClear();

    await act(async () => {
      sidebar.handleNewSession();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(ipc.addWorkspace).toHaveBeenCalledWith("/ws/one");
    expect(ipc.addWorkspace).toHaveBeenCalledWith("/ws/two");
    expect(useChatStore.getState().active).toEqual({
      engine: "codex",
      sessionId: null,
      workspacePath: "/ws/one",
    });
  });

  it("one directory failing to register does not affect the rest; the session lands in the first successful one", async () => {
    vi.mocked(platform.pickDirectories).mockResolvedValue(["/ws/denied", "/ws/ok"]);
    vi.mocked(ipc.addWorkspace).mockRejectedValueOnce(new Error("access denied"));

    await act(async () => {
      sidebar.handleNewSession();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(ipc.addWorkspace).toHaveBeenCalledWith("/ws/ok");
    expect(useChatStore.getState().active).toEqual({
      engine: "codex",
      sessionId: null,
      workspacePath: "/ws/ok",
    });
    // The failed directory still leaves a message for the user.
    expect(useChatStore.getState().actionError).toBeTruthy();
  });

  it("cancelling the directory picker creates no session (no empty tab left behind)", async () => {
    vi.mocked(platform.pickDirectories).mockResolvedValue([]);

    await act(async () => {
      sidebar.handleNewSession();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(useChatStore.getState().active).toBeNull();
    expect(useChatStore.getState().openTabs).toEqual([]);
  });

  it("a failed registration creates no session (no tab pointing at an unregistered directory)", async () => {
    // store.addWorkspaces swallows the exception and only leaves actionError; if
    // "New session" carried on regardless, it would open a pending session
    // pointing at an unregistered directory, exactly the "greyed-out composer"
    // state to eliminate, so it must report success (the list of successful paths).
    vi.mocked(platform.pickDirectories).mockResolvedValue(["/ws/denied"]);
    vi.mocked(ipc.addWorkspace).mockRejectedValueOnce(new Error("access denied"));

    await act(async () => {
      sidebar.handleNewSession();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(ipc.addWorkspace).toHaveBeenCalledWith("/ws/denied");
    expect(useChatStore.getState().active).toBeNull();
    expect(useChatStore.getState().openTabs).toEqual([]);
    // The failure reason is still shown to the user (the store owns the error bar).
    expect(useChatStore.getState().actionError).toBeTruthy();
  });
});

/**
 * With no tab open yet the composer still accepts input, and the text lands in
 * drafts[""] (sessionKey returns an empty string when active === null). That
 * draft belongs to the user's upcoming first session and must not become an
 * orphan that can never be read back once the session is created; other key
 * changes already migrate drafts (engine-events' pending → real id,
 * setActiveEngine's engine switch).
 */
describe("first-launch draft migration", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    useChatStore.setState({
      activeEngine: "codex",
      workspaces: [],
      sessions: [],
      openTabs: [],
      active: null,
      unseen: {},
      drafts: {},
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<Harness />);
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    useChatStore.setState({ drafts: {} });
  });

  it("moves the unbound draft over when a session opens and clears the empty key", () => {
    act(() => useChatStore.getState().setDraft(UNBOUND_DRAFT_KEY, "question typed right after install"));

    act(() => useChatStore.getState().startNewChat("/ws/a"));

    const drafts = useChatStore.getState().drafts;
    expect(drafts["new:codex:/ws/a"]).toBe("question typed right after install");
    expect(UNBOUND_DRAFT_KEY in drafts).toBe(false);
  });

  it("moves only once: a second workspace does not get the same draft", () => {
    act(() => useChatStore.getState().setDraft(UNBOUND_DRAFT_KEY, "belongs only to the first session"));

    act(() => useChatStore.getState().startNewChat("/ws/a"));
    act(() => useChatStore.getState().startNewChat("/ws/b"));

    const drafts = useChatStore.getState().drafts;
    expect(drafts["new:codex:/ws/a"]).toBe("belongs only to the first session");
    expect(drafts["new:codex:/ws/b"]).toBeUndefined();
  });

  it("does not overwrite a draft already on the target key; the unbound draft stays on the empty key", () => {
    act(() => {
      useChatStore.getState().setDraft(UNBOUND_DRAFT_KEY, "unbound");
      useChatStore.getState().setDraft("new:codex:/ws/a", "this session's own draft");
    });

    act(() => useChatStore.getState().startNewChat("/ws/a"));

    const drafts = useChatStore.getState().drafts;
    expect(drafts["new:codex:/ws/a"]).toBe("this session's own draft");
    // Trade-off A: better not to move it than to silently drop what the user
    // typed; the draft stays on the unbound key until the next "session without
    // a draft" takes it over (the next case pins down where it goes).
    expect(drafts[UNBOUND_DRAFT_KEY]).toBe("unbound");
  });

  it("the unbound draft is taken over by the next session that has no draft yet", () => {
    act(() => {
      useChatStore.getState().setDraft(UNBOUND_DRAFT_KEY, "unbound");
      useChatStore.getState().setDraft("new:codex:/ws/a", "this session's own draft");
    });

    act(() => useChatStore.getState().startNewChat("/ws/a")); // already has a draft → does not take over
    act(() => useChatStore.getState().startNewChat("/ws/b")); // no draft → takes over

    const drafts = useChatStore.getState().drafts;
    expect(drafts["new:codex:/ws/a"]).toBe("this session's own draft");
    expect(drafts["new:codex:/ws/b"]).toBe("unbound");
    expect(UNBOUND_DRAFT_KEY in drafts).toBe(false);
  });
});

describe("session context menu: terminal resume and file location", () => {
  const CLAUDE: SessionMeta = { ...SESSION, engine: "claude", sessionId: "12345678-abcd-4000-9000-123456789abc" };
  const UNSAFE: SessionMeta = { ...CLAUDE, sessionId: CLAUDE.sessionId + "\n" };
  const CODEX_UUID: SessionMeta = { ...SESSION, sessionId: "019a0000-0000-7000-8000-000000000001" };
  const OPENCODE: SessionMeta = { ...SESSION, engine: "opencode", sessionId: "ses_1", filePath: "/data/opencode.db\u001fses_1" };
  let handle: ReturnType<typeof useChatSidebar>;

  function MapHarness() {
    const sessions = [SESSION, OPENCODE, CLAUDE, UNSAFE, CODEX_UUID];
    handle = useChatSidebar({
      sessionById: new Map(sessions.map((session) => [`${session.engine}/${session.sessionId}`, session])),
      threadStreaming: [],
      threadRetrying: [],
      collapseSidebarOnMobile: () => {},
      composerInputRef: { current: null },
      setDialog: () => {},
    });
    return null;
  }

  beforeEach(async () => {
    vi.mocked(ipc.revealInFileManager).mockReset().mockResolvedValue(undefined);
    useChatStore.setState({ workspaces: [WS], sessions: [], openTabs: [], actionError: null });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(<MapHarness />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("copies the resume command for a native UUID and reports failure, refusing other engines and invalid IDs", async () => {
    vi.mocked(copyText).mockClear().mockResolvedValueOnce(false);
    await act(async () => handle.handleThreadAction(`codex/${CODEX_UUID.sessionId}`, "copyClaudeResume"));
    await act(async () => handle.handleThreadAction(`claude/${UNSAFE.sessionId}`, "copyClaudeResume"));
    expect(copyText).not.toHaveBeenCalled();

    await act(async () => handle.handleThreadAction(`claude/${CLAUDE.sessionId}`, "copyClaudeResume"));
    expect(copyText).toHaveBeenCalledExactlyOnceWith(`claude --resume ${CLAUDE.sessionId}`);
    expect(useChatStore.getState().actionError).toBe(i18n.t("chat.copyClaudeResumeFailed"));

    await act(async () => useChatStore.setState({ actionError: null }));
    await act(async () => handle.handleThreadAction(`claude/${CLAUDE.sessionId}`, "copyClaudeResume"));
    expect(copyText).toHaveBeenCalledTimes(2);
    expect(useChatStore.getState().actionError).toBeNull();
  });

  it("local sessions give the original file path, OpenCode database sessions give the real db file", () => {
    expect(sessionFileLocation(SESSION)).toBe("/local/s-1.jsonl");
    expect(sessionFileLocation(OPENCODE)).toBe("/data/opencode.db");
  });

  it("revealing the file path locates the real file in the file manager and reports failure instead of staying silent", async () => {
    await act(async () => handle.handleThreadAction("opencode/ses_1", "reveal"));
    expect(ipc.revealInFileManager).toHaveBeenCalledWith("/data/opencode.db");

    vi.mocked(ipc.revealInFileManager).mockRejectedValueOnce(new Error("gone"));
    await act(async () => handle.handleThreadAction("codex/s-1", "reveal"));
    expect(useChatStore.getState().actionError).toContain("gone");
  });
});

describe("useChatSidebar memo stability on tab switches", () => {
  it("keeps repos reference stable when opening or switching non-draft session tabs", async () => {
    const reposSeen: AiChatRepo[][] = [];
    function StabilityHarness() {
      const streaming = useChatStore((s) => s.streamingByKey["codex/s-1"] === true);
      const retrying = useChatStore((s) => s.retryingByKey["codex/s-1"] === true);
      const threadStreaming = useMemo(() => [streaming], [streaming]);
      const threadRetrying = useMemo(() => [retrying], [retrying]);
      const { repos } = useChatSidebar({
        sessionById: new Map(),
        threadStreaming,
        threadRetrying,
        collapseSidebarOnMobile: () => {},
        composerInputRef: { current: null },
        setDialog: () => {},
      });
      reposSeen.push(repos);
      return null;
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const r = createRoot(host);
    useChatStore.setState({
      workspaces: [WS],
      sessions: [SESSION],
      openTabs: [{ engine: "codex", sessionId: "s-1", workspacePath: "/ws/a" }],
      active: { engine: "codex", sessionId: "s-1", workspacePath: "/ws/a" },
    });
    try {
      await act(async () => r.render(<StabilityHarness />));
      const initial = reposSeen.at(-1);
      await act(async () => {
        useChatStore.setState({
          openTabs: [
            { engine: "codex", sessionId: "s-1", workspacePath: "/ws/a" },
            { engine: "codex", sessionId: "s-2", workspacePath: "/ws/a" },
          ],
          active: { engine: "codex", sessionId: "s-2", workspacePath: "/ws/a" },
        });
      });
      expect(reposSeen.at(-1)).toBe(initial);
    } finally {
      await act(async () => r.unmount());
      host.remove();
    }
  });
});
