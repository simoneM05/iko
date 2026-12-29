import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DirEntry, FileContent, SessionFileDocument, SessionMeta } from "@thock/ipc";

const mocks = vi.hoisted(() => ({
  listDir: vi.fn(),
  readFile: vi.fn(async (): Promise<FileContent> => ({ kind: "text", text: "", dataUrl: null, truncated: false })),
  readSessionFile: vi.fn(),
  writeSessionFile: vi.fn(),
  writeFile: vi.fn(),
  gitTreeStatus: vi.fn(),
  gitRepositorySummaries: vi.fn(),
  gitFileColors: vi.fn(),
}));
vi.mock("@thock/ipc", () => ({ ipc: mocks }));
import { useChatStore, type SessionState } from "@thock/chat/features/chat/store";
import { useGitStore } from "@thock/git/features/git/store";
import { FileChangedOnDisk, fileTreeWorkspaceKey, useFilesStore } from "@thock/files/features/files/store";
import { useFileTreePreferencesStore } from "@thock/files/features/files/tree-preferences";
import { buildVisibleNodes } from "@thock/files/features/files/visible-nodes";

const entry = (name: string, isDir = false): DirEntry => ({ name, isDir, size: 0, mtimeMs: 0 });
const emptyStatus = () => ({ repositories: [], fileColors: {} });

describe("file tree single-chain expansion and memory", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.gitTreeStatus.mockResolvedValue(emptyStatus());
    useFileTreePreferencesStore.setState({ hideIgnored: false });
    useFilesStore.setState({ root: "/chain", children: { "/chain": [entry("src", true)] }, expanded: { "/chain": true }, loadingDirs: {}, dirErrors: {}, repositories: {}, fileColors: {} });
    localStorage.removeItem(fileTreeWorkspaceKey("/chain"));
  });

  it("one click reads down the only-child folders to the chain end that holds files", async () => {
    mocks.listDir.mockImplementation(async (path: string) => ({
      "/chain/src": [entry("main", true)],
      "/chain/src/main": [entry("java", true)],
      "/chain/src/main/java": [entry("App.java")],
    })[path] ?? []);
    await useFilesStore.getState().toggleCompactDir(["/chain/src"]);
    expect(mocks.listDir.mock.calls.map(([path]) => path)).toEqual([
      "/chain/src", "/chain/src/main", "/chain/src/main/java",
    ]);
    expect(useFilesStore.getState().expanded).toMatchObject({
      "/chain/src": true, "/chain/src/main": true, "/chain/src/main/java": true,
    });
    expect(useFilesStore.getState().children["/chain/src/main/java"]).toEqual([entry("App.java")]);
  });

  it("collapsing a folder mid-read does not keep expanding late-arriving subfolders", async () => {
    let finish!: (entries: DirEntry[]) => void;
    mocks.listDir.mockReturnValue(new Promise<DirEntry[]>((resolve) => { finish = resolve; }));
    const click = useFilesStore.getState().toggleCompactDir(["/chain/src"]);
    await useFilesStore.getState().toggleDir("/chain/src");
    finish([entry("main", true)]);
    await click;
    expect(useFilesStore.getState().expanded["/chain/src/main"]).toBeUndefined();
    expect(mocks.listDir).toHaveBeenCalledTimes(1);
  });

  it("with Git-ignored entries hidden, it neither follows them nor bulk-expands them", async () => {
    useFileTreePreferencesStore.setState({ hideIgnored: true });
    useFilesStore.setState({ children: {
      "/chain": [entry("src", true), { ...entry("cache", true), ignored: true }],
      "/chain/src": [{ ...entry("ignored", true), ignored: true }, entry("Main.java")],
      "/chain/cache": [],
    } });
    await useFilesStore.getState().toggleCompactDir(["/chain/src"]);
    expect(useFilesStore.getState().expanded["/chain/src/ignored"]).toBeUndefined();
    useFilesStore.getState().expandLoadedDirs();
    expect(useFilesStore.getState().expanded["/chain/cache"]).toBeUndefined();
    expect(mocks.listDir).not.toHaveBeenCalled();
  });

  it("collapsing a parent clears descendant expanded paths; persistence keeps only reachable paths", async () => {
    useFilesStore.setState({ expanded: { "/chain": true, "/chain/src": true, "/chain/src/main": true } });
    await useFilesStore.getState().toggleDir("/chain/src");
    expect(useFilesStore.getState().expanded).toEqual({ "/chain": true });
    expect(JSON.parse(localStorage.getItem(fileTreeWorkspaceKey("/chain"))!)).toEqual({ expanded: ["/chain"] });
  });

  it("switching workspaces restores each one's expanded paths; persisted data has no filter settings", () => {
    mocks.listDir.mockResolvedValue([]);
    useFilesStore.setState({ expanded: { "/chain": true, "/chain/src": true } });
    useFilesStore.getState().setRoot("/other");
    expect(useFilesStore.getState().expanded).toEqual({ "/other": true });
    useFilesStore.getState().setRoot("/chain");
    expect(useFilesStore.getState().expanded).toEqual({ "/chain": true, "/chain/src": true });
    expect(JSON.parse(localStorage.getItem(fileTreeWorkspaceKey("/chain"))!)).toEqual({
      expanded: ["/chain", "/chain/src"],
    });
  });

  it("when the chain ends in a nested repository, one click still expands into its contents", async () => {
    mocks.listDir.mockImplementation(async (path: string) => ({
      "/chain/src": [entry("repo", true)],
      "/chain/src/repo": [entry("index.ts")],
    })[path] ?? []);
    mocks.gitTreeStatus.mockImplementation(async (requests: { path: string }[]) => ({
      repositories: requests.some((request) => request.path === "/chain/src")
        ? [{ path: "/chain/src/repo", branch: "main", changed: 0, untracked: 0 }]
        : [],
      fileColors: {},
    }));
    await useFilesStore.getState().toggleCompactDir(["/chain/src"]);
    expect(mocks.listDir.mock.calls.map(([path]) => path)).toEqual(["/chain/src", "/chain/src/repo"]);
    const row = buildVisibleNodes({ ...useFilesStore.getState(), hideIgnored: false })[1];
    expect(row).toMatchObject({ name: "src/repo", path: "/chain/src/repo", expanded: true });
  });

  it("the single chain breaks where Git-ignored state changes; a click does not cross the boundary", async () => {
    mocks.listDir.mockImplementation(async (path: string) => ({
      "/chain/src": [{ ...entry("gen", true), ignored: true }],
      "/chain/src/gen": [{ ...entry("out.ts"), ignored: true }],
    })[path] ?? []);
    await useFilesStore.getState().toggleCompactDir(["/chain/src"]);
    expect(mocks.listDir.mock.calls.map(([path]) => path)).toEqual(["/chain/src"]);
    expect(useFilesStore.getState().expanded["/chain/src/gen"]).toBeUndefined();
  });

  it("clicking the workspace root row expands only one level, not down the single chain", async () => {
    useFilesStore.setState({ expanded: {} });
    // A finite listing: a regression then fails instead of looping forever.
    mocks.listDir.mockImplementation(async (path: string) => ({ "/chain/src": [entry("App.ts")] })[path] ?? []);
    await useFilesStore.getState().toggleCompactDir(["/chain"]);
    expect(useFilesStore.getState().expanded).toEqual({ "/chain": true });
    expect(mocks.listDir).not.toHaveBeenCalled();
  });

  it("creating inside a collapsed compacted row expands every level of that row", async () => {
    useFilesStore.setState({ children: {
      "/chain": [entry("a", true)],
      "/chain/a": [entry("b", true)],
      "/chain/a/b": [entry("c", true)],
      "/chain/a/b/c": [entry("created.ts")],
    } });
    await useFilesStore.getState().revealDir("/chain/a/b/c");
    expect(mocks.listDir).not.toHaveBeenCalled();
    const row = buildVisibleNodes({ ...useFilesStore.getState(), hideIgnored: false })[1];
    expect(row).toMatchObject({ name: "a/b/c", expanded: true });
    expect(JSON.parse(localStorage.getItem(fileTreeWorkspaceKey("/chain"))!).expanded).toContain("/chain/a/b/c");
  });

  it("expanding loaded folders keeps expanded folders that are still being read", () => {
    useFilesStore.setState({
      children: { "/chain": [entry("src", true), entry("slow", true)], "/chain/src": [] },
      expanded: { "/chain": true, "/chain/slow": true },
      loadingDirs: { "/chain/slow": true },
    });
    useFilesStore.getState().expandLoadedDirs();
    expect(useFilesStore.getState().expanded).toEqual({ "/chain": true, "/chain/src": true, "/chain/slow": true });
  });

  it("refresh rereads collapsed loaded folders so expanding again shows fresh content", async () => {
    useFilesStore.setState({ children: { "/chain": [entry("src", true)], "/chain/src": [entry("old.ts")] } });
    mocks.listDir.mockImplementation(async (path: string) => ({
      "/chain": [entry("src", true)],
      "/chain/src": [entry("new.ts")],
    })[path] ?? []);
    await useFilesStore.getState().refreshTree();
    expect(mocks.listDir.mock.calls.map(([path]) => path).sort()).toEqual(["/chain", "/chain/src"]);
    await useFilesStore.getState().toggleCompactDir(["/chain/src"]);
    expect(useFilesStore.getState().children["/chain/src"]).toEqual([entry("new.ts")]);
  });

  it("after refresh, loaded folders no longer listed by their parent drop their cache and no longer feed stale content into Git coloring", async () => {
    useFilesStore.setState({
      children: { "/chain": [entry("src", true), entry("gone", true)], "/chain/src": [], "/chain/gone": [entry("old.ts")] },
      expanded: { "/chain": true, "/chain/gone": true },
    });
    mocks.listDir.mockImplementation(async (path: string) => {
      if (path === "/chain/gone") throw new Error("not found");
      return ({ "/chain": [entry("src", true)] } as Record<string, DirEntry[]>)[path] ?? [];
    });
    await useFilesStore.getState().refreshTree();
    expect(useFilesStore.getState().children["/chain/gone"]).toBeUndefined();
    expect(mocks.gitTreeStatus.mock.calls[0][0].map((request: { path: string }) => request.path).sort()).toEqual(["/chain", "/chain/src"]);
  });

  it("refresh retries expanded folders whose read failed", async () => {
    useFilesStore.setState({
      children: { "/chain": [entry("src", true)] },
      expanded: { "/chain": true, "/chain/src": true },
      dirErrors: { "/chain/src": "denied" },
    });
    mocks.listDir.mockImplementation(async (path: string) => ({
      "/chain": [entry("src", true)],
      "/chain/src": [entry("Main.java")],
    })[path] ?? []);
    await useFilesStore.getState().refreshTree();
    expect(mocks.listDir.mock.calls.map(([path]) => path).sort()).toEqual(["/chain", "/chain/src"]);
    expect(useFilesStore.getState().dirErrors["/chain/src"]).toBeUndefined();
    expect(useFilesStore.getState().children["/chain/src"]).toEqual([entry("Main.java")]);
  });

  it("when a refresh supersedes the first read mid-click, the chain still expands to the end in one go", async () => {
    const pending: Array<(entries: DirEntry[]) => void> = [];
    const listings: Record<string, DirEntry[]> = {
      "/chain": [entry("src", true)],
      "/chain/src": [entry("main", true)],
      "/chain/src/main": [entry("App.java")],
    };
    let srcCalls = 0;
    mocks.listDir.mockImplementation((path: string) => {
      if (path === "/chain/src" && srcCalls++ < 2) return new Promise<DirEntry[]>((resolve) => pending.push(resolve));
      return Promise.resolve(listings[path] ?? []);
    });
    const click = useFilesStore.getState().toggleCompactDir(["/chain/src"]);
    const refresh = useFilesStore.getState().refreshTree();
    // The click's own listing lands first, already superseded by the refresh.
    pending[0]([entry("main", true)]);
    await click;
    pending[1]([entry("main", true)]);
    await refresh;
    expect(useFilesStore.getState().expanded).toMatchObject({ "/chain/src": true, "/chain/src/main": true });
    expect(useFilesStore.getState().children["/chain/src/main"]).toEqual([entry("App.java")]);
  });

  it("with a backslash in a folder name (macOS/Linux), click and display still agree on Git-ignored state", async () => {
    useFilesStore.setState({ children: {
      "/chain": [{ ...entry("x\\y", true), ignored: true }],
      "/chain/x\\y": [{ ...entry("gen", true), ignored: true }],
      "/chain/x\\y/gen": [{ ...entry("out.ts"), ignored: true }],
    } });
    await useFilesStore.getState().toggleCompactDir(["/chain/x\\y"]);
    const row = buildVisibleNodes({ ...useFilesStore.getState(), hideIgnored: false })[1];
    expect(row).toMatchObject({ name: "x\\y/gen", expanded: true });
  });

  it("expanded paths are remembered even when a disk root is the workspace", () => {
    useFilesStore.setState({ root: "C:\\", children: {}, expanded: { "C:\\": true, "C:\\src": true, "C:\\src/app": true, "C:\\gone/x": true } });
    expect(JSON.parse(localStorage.getItem(fileTreeWorkspaceKey("C:\\"))!)).toEqual({
      expanded: ["C:\\", "C:\\src", "C:\\src/app"],
    });
    localStorage.removeItem(fileTreeWorkspaceKey("C:\\"));
  });

  it("refresh does not reread currently hidden Git-ignored folders", async () => {
    useFileTreePreferencesStore.setState({ hideIgnored: true });
    useFilesStore.setState({
      children: { "/chain": [{ ...entry("cache", true), ignored: true }], "/chain/cache": [] },
      expanded: { "/chain": true, "/chain/cache": true },
    });
    mocks.listDir.mockResolvedValue([]);
    await useFilesStore.getState().refreshTree();
    expect(mocks.listDir.mock.calls.map(([path]) => path)).toEqual(["/chain"]);
    // The hidden level is dropped instead of kept stale; it loads fresh
    // once the switch shows it again.
    expect(useFilesStore.getState().children["/chain/cache"]).toBeUndefined();
  });
});

describe("file tree Git refresh", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
    mocks.listDir.mockResolvedValue([entry("file.txt")]);
    mocks.gitTreeStatus.mockResolvedValue(emptyStatus());
    mocks.gitRepositorySummaries.mockResolvedValue([]);
    mocks.gitFileColors.mockResolvedValue({});
    // `sub` was loaded and then collapsed: a refresh still re-reads it, so
    // reopening it (or a Git action's refresh) never shows an old listing.
    useFilesStore.setState({ root: "/repo", children: { "/repo": [entry("sub", true)], "/repo/sub": [] }, expanded: { "/repo": true }, loadingDirs: {}, dirErrors: {}, repositories: {}, fileColors: {}, refreshing: false });
  });

  it("batches all loaded levels instead of requesting a scan per directory", async () => {
    // The root keeps listing `sub`; a level its parent no longer lists is
    // dropped rather than refreshed.
    mocks.listDir.mockImplementation(async (path: string) => (path === "/repo" ? [entry("sub", true)] : [entry("file.txt")]));
    await useFilesStore.getState().refreshTree();
    expect(mocks.gitTreeStatus).toHaveBeenCalledTimes(1);
    expect(mocks.gitTreeStatus).toHaveBeenCalledWith([
      { path: "/repo", files: ["sub"], directories: ["sub"] },
      { path: "/repo/sub", files: ["file.txt"], directories: [] },
    ]);
    expect(mocks.gitFileColors).not.toHaveBeenCalled();
    expect(mocks.gitRepositorySummaries).not.toHaveBeenCalled();
  });

  it("keeps refreshing true until Git settles and rejects duplicate refreshes", async () => {
    vi.useFakeTimers();
    let finish!: (value: ReturnType<typeof emptyStatus>) => void;
    const pending = new Promise<ReturnType<typeof emptyStatus>>((resolve) => { finish = resolve; });
    mocks.gitTreeStatus.mockReturnValue(pending);
    mocks.gitFileColors.mockReturnValue(pending);
    const refresh = useFilesStore.getState().refreshTree();
    await vi.advanceTimersByTimeAsync(600);
    expect(useFilesStore.getState().refreshing).toBe(true);
    await useFilesStore.getState().refreshTree();
    expect(mocks.listDir).toHaveBeenCalledTimes(2);
    finish(emptyStatus());
    await refresh;
    expect(useFilesStore.getState().refreshing).toBe(false);
  });

  it("removes obsolete repository badges and colors after a successful refresh", async () => {
    useFilesStore.setState({ repositories: { "/repo": { path: "/repo", branch: "main", changed: 1, untracked: 0 } }, fileColors: { "/repo": { "file.txt": "modified" } } });
    await useFilesStore.getState().refreshTree();
    expect(useFilesStore.getState().repositories).toEqual({});
    expect(useFilesStore.getState().fileColors["/repo"]).toEqual({});
  });

  it("awaits Git when invalidating a directory and recovers from Git failure", async () => {
    let fail!: (error: Error) => void;
    mocks.gitTreeStatus.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    let settled = false;
    const refresh = useFilesStore.getState().invalidateDir("/repo").then(() => { settled = true; });
    await vi.waitFor(() => expect(mocks.gitTreeStatus).toHaveBeenCalledTimes(1));
    expect(settled).toBe(false);
    fail(new Error("Git unavailable"));
    await refresh;
    expect(settled).toBe(true);
    expect(useFilesStore.getState().children["/repo"]).toEqual([entry("file.txt")]);
  });

  it("retains cached Git state on failure and allows a fresh retry", async () => {
    useFilesStore.setState({ fileColors: { "/repo": { "file.txt": "modified" } } });
    mocks.gitTreeStatus.mockRejectedValueOnce(new Error("Git unavailable"));
    await useFilesStore.getState().refreshTree();
    expect(useFilesStore.getState().refreshing).toBe(false);
    expect(useFilesStore.getState().fileColors["/repo"]).toEqual({ "file.txt": "modified" });
    await useFilesStore.getState().refreshTree();
    expect(mocks.gitTreeStatus).toHaveBeenCalledTimes(2);
    expect(useFilesStore.getState().fileColors["/repo"]).toEqual({});
  });

  it("discards old Git replies after switching away and back to the same root", async () => {
    let finish!: (value: { repositories: []; fileColors: Record<string, Record<string, string>> }) => void;
    mocks.gitTreeStatus.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const refresh = useFilesStore.getState().refreshTree();
    await vi.waitFor(() => expect(mocks.gitTreeStatus).toHaveBeenCalledTimes(1));
    useFilesStore.getState().setRoot("");
    useFilesStore.getState().setRoot("/repo");
    await vi.waitFor(() => expect(mocks.gitTreeStatus).toHaveBeenCalledTimes(2));
    finish({ repositories: [], fileColors: { "/repo": { "stale.txt": "modified" } } });
    await refresh;
    expect(useFilesStore.getState().fileColors["/repo"]).toEqual({});
  });
});

/** list_dir runs on a background thread, so two listings of the same folder may
 *  return out of order: only the latest one may write. */
describe("file tree listings of one directory", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
    mocks.gitTreeStatus.mockResolvedValue(emptyStatus());
    useFilesStore.setState({ root: "/repo", children: { "/repo": [entry("old.txt")] }, expanded: {}, loadingDirs: {}, dirErrors: {}, repositories: {}, fileColors: {}, refreshing: false });
  });

  function deferredListing() {
    let resolve!: (entries: DirEntry[]) => void;
    mocks.listDir.mockReturnValueOnce(new Promise<DirEntry[]>((r) => { resolve = r; }));
    return resolve;
  }

  it("asks for Git ignore flags bounded by the tree root", async () => {
    mocks.listDir.mockResolvedValue([entry("a.txt")]);
    await useFilesStore.getState().invalidateDir("/repo");
    expect(mocks.listDir).toHaveBeenCalledWith("/repo", { gitIgnoreRoot: "/repo" });
  });

  it("a refresh listing that resolves after a newer invalidate does not overwrite it", async () => {
    const finishRefresh = deferredListing();
    mocks.listDir.mockResolvedValueOnce([entry("renamed.txt")]);
    const refresh = useFilesStore.getState().refreshTree();
    await useFilesStore.getState().invalidateDir("/repo");
    expect(useFilesStore.getState().children["/repo"]).toEqual([entry("renamed.txt")]);

    finishRefresh([entry("before-rename.txt")]);
    await refresh;
    expect(useFilesStore.getState().children["/repo"]).toEqual([entry("renamed.txt")]);
    expect(useFilesStore.getState().refreshing).toBe(false);
  });

  it("a superseded first load still clears its loading flag", async () => {
    useFilesStore.setState({ children: { "/repo": [entry("sub", true)] }, expanded: { "/repo": true, "/repo/sub": true } });
    const finishLoad = deferredListing();
    mocks.listDir.mockImplementation(async (path: string) => (path === "/repo" ? [entry("sub", true)] : [entry("fresh.txt")]));
    const load = useFilesStore.getState().ensureDir("/repo/sub");
    await useFilesStore.getState().refreshTree();
    expect(useFilesStore.getState().children["/repo/sub"]).toEqual([entry("fresh.txt")]);

    finishLoad([entry("stale.txt")]);
    await load;
    expect(useFilesStore.getState().children["/repo/sub"]).toEqual([entry("fresh.txt")]);
    expect(useFilesStore.getState().loadingDirs["/repo/sub"]).toBeUndefined();
  });
});

/** When a file takes the center, the other center surfaces (plugin hub / plugin
 *  page / diff / release notes) must give way; otherwise the editor tab lights
 *  up while the view stays on the previous surface. */
describe("center surfaces are mutually exclusive when a file opens", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useFilesStore.setState({
      root: "/repo",
      children: {},
      expanded: {},
      loadingDirs: {},
      dirErrors: {},
      repositories: {},
      fileColors: {},
      refreshing: false,
      openFiles: [],
      fileStates: {},
      activeFilePath: null,
      dirtyPaths: {},
    });
    useGitStore.setState({
      diffView: { workspacePath: "/repo", target: { file: "a.ts", staged: false } },
    });
  });

  afterEach(() => {
    useGitStore.setState({ diffView: null });
  });

  function expectOnlyFileLeft() {
    expect(useGitStore.getState().diffView).toBeNull();
  }

  it("openFile (file tree / search) moves the other center surfaces aside", async () => {
    await useFilesStore.getState().openFile("/repo/a.ts");
    expectOnlyFileLeft();
    expect(useFilesStore.getState().activeFilePath).toBe("/repo/a.ts");
  });

  it("activateFile (tab selection / already loaded file) clears them too", () => {
    useFilesStore.setState({
      fileStates: {
        "/repo/a.ts": {
          path: "/repo/a.ts",
          content: { kind: "text", text: "", dataUrl: null, truncated: false, readOnly: false },
          loading: false,
          error: null,
          loadNonce: 0,
        },
      },
    });
    useFilesStore.getState().activateFile("/repo/a.ts");
    expectOnlyFileLeft();
    expect(useFilesStore.getState().activeFilePath).toBe("/repo/a.ts");
  });
});

describe("rereading a file with another encoding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readFile.mockResolvedValue({
      kind: "text",
      text: "中文",
      dataUrl: null,
      truncated: false,
      encoding: "gbk",
      bom: false,
      decodeError: false,
    });
    useFilesStore.setState({
      fileStates: {
        "/repo/legacy.txt": {
          path: "/repo/legacy.txt",
          content: { kind: "text", text: "", dataUrl: null, truncated: false },
          loading: false,
          error: null,
          loadNonce: 0,
        },
      },
    });
  });

  it("passes a manually selected encoding to the file reader", async () => {
    await useFilesStore.getState().reloadFile("/repo/legacy.txt", "gbk");
    expect(mocks.readFile).toHaveBeenCalledWith("/repo/legacy.txt", "gbk");
    expect(useFilesStore.getState().fileStates["/repo/legacy.txt"].content?.encoding).toBe("gbk");
  });
});

describe("native session editor tabs", () => {
  const session: SessionMeta = {
    engine: "omp", sessionId: "edited", workspacePath: "/repo",
    filePath: "/home/me/.omp/agent/sessions/repo/timestamp_edited.jsonl",
    fileSize: 2_000_000, fileMtimeMs: 1, title: "Edited", preview: "",
    createdAt: 1, updatedAt: 1, messageCount: 2, pinned: false, customTitle: null,
  };

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.writeSessionFile.mockImplementation(async (_engine: string, id: string, text: string) => ({ path: session.filePath, name: `${id}.json`, text, version: "saved" }));
    useFilesStore.setState({ openFiles: [], fileStates: {}, activeFilePath: null, drafts: {}, dirtyPaths: {}, glassFile: null });
  });

  it("opens a complete large source and keeps an unsaved draft when opened again", async () => {
    const text = "x".repeat(1_100_000);
    mocks.readSessionFile.mockResolvedValue({ path: session.filePath, name: "timestamp_edited.jsonl", text, version: "A" });
    await useFilesStore.getState().openSessionFile(session);
    const key = useFilesStore.getState().activeFilePath!;
    const entry = useFilesStore.getState().fileStates[key];
    expect(entry.content).toMatchObject({ text, truncated: false, kind: "text" });
    expect(entry.sourcePath).toBe(session.filePath);
    expect(entry.name).toBe("timestamp_edited.jsonl");
    useFilesStore.getState().setDraft(key, "draft");
    mocks.readSessionFile.mockResolvedValue({ path: session.filePath, name: "timestamp_edited.jsonl", text: "Externally changed", version: "B" });
    await useFilesStore.getState().openSessionFile(session);
    expect(useFilesStore.getState().fileStates[key]).toBe(entry);
    expect(useFilesStore.getState().dirtyPaths[key]).toBe(true);
    expect(useFilesStore.getState().openFiles).toEqual([key]);
  });

  it("two OpenCode sessions sharing one database remain independently editable", async () => {
    const one = { ...session, engine: "opencode", sessionId: "one", filePath: "/data/opencode.db\u001fone" };
    const two = { ...one, sessionId: "two", filePath: "/data/opencode.db\u001ftwo" };
    mocks.readSessionFile.mockImplementation(async (_engine: string, id: string) => ({ path: "/data/opencode.db", name: `${id}.json`, text: JSON.stringify({ sessionId: id }), version: id }));
    await useFilesStore.getState().openSessionFile(one);
    const oneKey = useFilesStore.getState().activeFilePath!;
    await useFilesStore.getState().openSessionFile(two);
    const twoKey = useFilesStore.getState().activeFilePath!;
    expect(oneKey).not.toBe(twoKey);
    expect(useFilesStore.getState().fileStates[oneKey].content?.text).toBe('{"sessionId":"one"}');
    expect(useFilesStore.getState().fileStates[twoKey].content?.text).toBe('{"sessionId":"two"}');
    await useFilesStore.getState().saveFile(oneKey, '{"sessionId":"one","text":"Edited"}');
    expect(useFilesStore.getState().fileStates[oneKey].content?.text).toBe('{"sessionId":"one","text":"Edited"}');
    expect(useFilesStore.getState().fileStates[twoKey].content?.text).toBe('{"sessionId":"two"}');
  });

  it("does not recreate a session editor closed during its initial read", async () => {
    const pending = Promise.withResolvers<any>();
    mocks.readSessionFile.mockReturnValueOnce(pending.promise);
    const opening = useFilesStore.getState().openSessionFile(session);
    const key = useFilesStore.getState().activeFilePath!;
    useFilesStore.getState().closeFile(key);
    pending.resolve({ path: session.filePath, name: "timestamp_edited.jsonl", text: "Late source", version: "late" });
    await opening;
    expect(useFilesStore.getState().fileStates[key]).toBeUndefined();
    expect(useFilesStore.getState().activeFilePath).toBeNull();
  });

  const document = (text: string, version = text) => ({ path: session.filePath, name: "edited.jsonl", text, version });

  it("reopens a clean tab with the appended turn and its current version", async () => {
    mocks.readSessionFile.mockResolvedValueOnce(document("A")).mockResolvedValueOnce(document("A+B"));
    await useFilesStore.getState().openSessionFile(session);
    const key = useFilesStore.getState().activeFilePath!;
    await useFilesStore.getState().openSessionFile(session);
    expect(useFilesStore.getState().fileStates[key]).toMatchObject({ content: { text: "A+B" }, version: "A+B", loadNonce: 2 });
    await useFilesStore.getState().saveFile(key, "A+B edited");
    expect(mocks.writeSessionFile).toHaveBeenLastCalledWith("omp", "edited", "A+B edited", "A+B");
  });

  it("retains the dirty version on conflict and advances it after each successful save", async () => {
    mocks.readSessionFile.mockResolvedValue(document("A"));
    await useFilesStore.getState().openSessionFile(session);
    const key = useFilesStore.getState().activeFilePath!;
    useFilesStore.getState().setDraft(key, "draft");
    mocks.writeSessionFile.mockRejectedValueOnce(new Error("SESSION_EDIT_CONFLICT"));
    await expect(useFilesStore.getState().saveFile(key, "draft")).rejects.toThrow();
    expect(useFilesStore.getState().fileStates[key]).toMatchObject({ content: { text: "A" }, version: "A" });
    expect(useFilesStore.getState().dirtyPaths[key]).toBe(true);
    await useFilesStore.getState().openSessionFile(session);
    expect(mocks.readSessionFile).toHaveBeenCalledTimes(1);
    await useFilesStore.getState().saveFile(key, "first");
    await useFilesStore.getState().saveFile(key, "second");
    expect(mocks.writeSessionFile).toHaveBeenLastCalledWith("omp", "edited", "second", "saved");
  });

  it("ignores an older read that resolves after the newest reopen", async () => {
    const old = Promise.withResolvers<SessionFileDocument>();
    mocks.readSessionFile.mockReturnValueOnce(old.promise).mockResolvedValueOnce(document("A+B"));
    const opening = useFilesStore.getState().openSessionFile(session);
    const key = useFilesStore.getState().activeFilePath!;
    await useFilesStore.getState().openSessionFile(session);
    old.resolve(document("A"));
    await opening;
    expect(useFilesStore.getState().fileStates[key]).toMatchObject({ content: { text: "A+B" }, version: "A+B" });
  });

  it("does not apply a late save to a closed and reopened session", async () => {
    mocks.readSessionFile.mockResolvedValueOnce(document("A")).mockResolvedValueOnce(document("A+B"));
    await useFilesStore.getState().openSessionFile(session);
    const key = useFilesStore.getState().activeFilePath!;
    const pending = Promise.withResolvers<SessionFileDocument>();
    mocks.writeSessionFile.mockReturnValueOnce(pending.promise);
    const saving = useFilesStore.getState().saveFile(key, "edited A");
    useFilesStore.getState().closeFile(key);
    await useFilesStore.getState().openSessionFile(session);
    pending.resolve(document("edited A"));
    await expect(saving).rejects.toThrow();
    expect(useFilesStore.getState().fileStates[key]).toMatchObject({ content: { text: "A+B" }, version: "A+B" });
  });

  it("blocks overlapping saves and reloads until the saved token is available", async () => {
    mocks.readSessionFile.mockResolvedValue(document("A"));
    await useFilesStore.getState().openSessionFile(session);
    const key = useFilesStore.getState().activeFilePath!;
    const pending = Promise.withResolvers<SessionFileDocument>();
    mocks.writeSessionFile.mockReturnValueOnce(pending.promise);
    const saving = useFilesStore.getState().saveFile(key, "edited");
    await useFilesStore.getState().openSessionFile(session);
    await expect(useFilesStore.getState().saveFile(key, "second")).rejects.toThrow();
    expect(mocks.readSessionFile).toHaveBeenCalledTimes(1);
    expect(mocks.writeSessionFile).toHaveBeenCalledTimes(1);
    pending.resolve(document("edited", "new-version"));
    await saving;
    await useFilesStore.getState().saveFile(key, "second");
    expect(mocks.writeSessionFile).toHaveBeenLastCalledWith("omp", "edited", "second", "new-version");
  });

  it("re-reads a conversation the chat already shows after a save, without switching to it", async () => {
    const original = useChatStore.getState();
    const reloadSession = vi.fn(async () => {});
    try {
      useChatStore.setState({ reloadSession, sessions: [session], bySession: {} });
      mocks.readSessionFile.mockResolvedValue(document("A"));
      await useFilesStore.getState().openSessionFile(session);
      const key = useFilesStore.getState().activeFilePath!;
      await useFilesStore.getState().saveFile(key, "not loaded in chat");
      expect(reloadSession).not.toHaveBeenCalled();

      useChatStore.setState({ bySession: { "omp/edited": {} as SessionState } });
      mocks.writeSessionFile.mockRejectedValueOnce(new Error("SESSION_EDIT_CONFLICT"));
      await expect(useFilesStore.getState().saveFile(key, "conflict")).rejects.toThrow();
      expect(reloadSession).not.toHaveBeenCalled();

      await useFilesStore.getState().saveFile(key, "saved and shown");
      expect(reloadSession).toHaveBeenCalledTimes(1);
      expect(reloadSession).toHaveBeenCalledWith(session);
      expect(useFilesStore.getState().activeFilePath).toBe(key);

      // A history load already running may have read the pre-save source:
      // re-read once after it settles, not during it.
      useChatStore.setState({ bySession: { "omp/edited": { loading: true } as SessionState } });
      await useFilesStore.getState().saveFile(key, "saved during a load");
      expect(reloadSession).toHaveBeenCalledTimes(1);
      useChatStore.setState({ bySession: { "omp/edited": { loading: false } as SessionState } });
      expect(reloadSession).toHaveBeenCalledTimes(2);
      useChatStore.setState({ bySession: { "omp/edited": { loading: false } as SessionState } });
      expect(reloadSession).toHaveBeenCalledTimes(2);
    } finally {
      useChatStore.setState(original, true);
    }
  });

  it("rejects edits without a source version", async () => {
    mocks.readSessionFile.mockResolvedValue({ path: session.filePath, name: "edited.jsonl", text: "A" });
    await useFilesStore.getState().openSessionFile(session);
    await expect(useFilesStore.getState().saveFile(useFilesStore.getState().activeFilePath!, "draft")).rejects.toThrow();
    expect(mocks.writeSessionFile).not.toHaveBeenCalled();
  });

  it("does not open an agy editor", async () => {
    await useFilesStore.getState().openSessionFile({ ...session, engine: "agy" });
    expect(mocks.readSessionFile).not.toHaveBeenCalled();
    expect(useFilesStore.getState().openFiles).toEqual([]);
  });

  it("rejects an agy save even if a caller supplies an editor entry", async () => {
    const key = "session:agy/edited";
    useFilesStore.setState({ fileStates: { [key]: {
      path: key, session: { ...session, engine: "agy" }, version: "old",
      content: { kind: "text", text: "old", dataUrl: null, truncated: false }, loading: false, error: null, loadNonce: 1,
    } } });
    await expect(useFilesStore.getState().saveFile(key, "new")).rejects.toThrow();
    expect(mocks.writeSessionFile).not.toHaveBeenCalled();
  });

  it("saves an ordinary file only over the version it read", async () => {
    const path = "/repo/notes.txt";
    useFilesStore.setState({ fileStates: { [path]: {
      path, content: { kind: "text", text: "old", dataUrl: null, truncated: false, version: "v1" }, loading: false, error: null, loadNonce: 1,
    } } });
    mocks.writeFile.mockResolvedValueOnce("v2").mockRejectedValueOnce(new Error("FILE_CHANGED_ON_DISK")).mockResolvedValueOnce("v4");
    await useFilesStore.getState().saveFile(path, "new");
    expect(mocks.writeFile).toHaveBeenLastCalledWith(path, "new", "utf-8", false, "lf", "v1");
    await expect(useFilesStore.getState().saveFile(path, "mine")).rejects.toThrow(FileChangedOnDisk);
    expect(mocks.writeFile).toHaveBeenLastCalledWith(path, "mine", "utf-8", false, "lf", "v2");
    expect(useFilesStore.getState().fileStates[path].content?.text).toBe("new");
    await useFilesStore.getState().saveFile(path, "new", true);
    expect(mocks.writeFile).toHaveBeenLastCalledWith(path, "new", "utf-8", false, "lf", null);
    expect(mocks.writeSessionFile).not.toHaveBeenCalled();
    expect(useFilesStore.getState().fileStates[path].content?.text).toBe("new");
  });
});
