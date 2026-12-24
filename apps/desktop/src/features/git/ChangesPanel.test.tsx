import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChangesPanel } from "@thock/git/features/git/ChangesPanel";
import { ipc } from "@thock/ipc";
import { useGitStore } from "@thock/git/features/git/store";
import { ChatSidePanel } from "@thock/chat/features/chat/ChatSidePanel";

vi.mock("@thock/files/features/files/FilesPanel", () => ({ FilesPanel: () => <div>files</div> }));

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@thock/git/features/git/ChangesPanelHeader", () => ({
  ChangesPanelHeader: ({ error, pending, run, onDismissError, onDiscardAll }: {
    error?: string;
    pending: Record<string, true>;
    run: (key: string, action: () => Promise<unknown>) => void;
    onDismissError: () => void;
    onDiscardAll?: () => void;
  }) => (
    <header>
      {error}{pending.discard ? "discard pending" : ""}
      {onDiscardAll && <button onClick={onDiscardAll}>header discard all</button>}
      <button onClick={() => run("pull", () => Promise.reject(new Error("pull failed")))}>header pull</button>
      {error && <button onClick={onDismissError}>dismiss error</button>}
    </header>
  ),
}));
vi.mock("@thock/git/features/git/CommitFooter", () => ({
  CommitFooter: ({ commitMsg, onCommitMsgChange }: { commitMsg: string; onCommitMsgChange: (value: string) => void }) => (
    <footer><textarea value={commitMsg} onChange={(event) => onCommitMsgChange(event.target.value)} /><button onClick={() => onCommitMsgChange("saved draft")}>write draft</button></footer>
  ),
}));
vi.mock("@thock/ui/components/dialogs", () => ({
  ConfirmDialog: ({ onConfirm }: { onConfirm: () => void }) => <button onClick={onConfirm}>confirm</button>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("ChangesPanel virtual rows", () => {
  let container: HTMLDivElement;
  let root: Root;
  const resizeCallbacks = new Map<Element, Set<() => void>>();

  beforeEach(() => {
    resizeCallbacks.clear();
    vi.stubGlobal("ResizeObserver", class {
      private observed = new Set<Element>();
      private notify: () => void;
      constructor(callback: ResizeObserverCallback) {
        this.notify = () => callback([], this as unknown as ResizeObserver);
      }
      observe(element: Element) {
        this.observed.add(element);
        const callbacks = resizeCallbacks.get(element) ?? new Set();
        callbacks.add(this.notify);
        resizeCallbacks.set(element, callbacks);
      }
      unobserve(element: Element) { resizeCallbacks.get(element)?.delete(this.notify); }
      disconnect() { for (const element of this.observed) this.unobserve(element); }
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(320);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
    useGitStore.setState({
      statusByWorkspace: {
        "/repo": {
          branch: "main", ahead: 0, behind: 0,
          staged: [{ path: "staged.ts", status: "M" }],
          unstaged: Array.from({ length: 2000 }, (_, index) => ({ path: `file-${index}.ts`, status: "M" })),
          untracked: [{ path: "new.ts", status: "added" }],
        },
      },
      errorByWorkspace: {},
      refresh: vi.fn().mockResolvedValue(undefined),
      loadBranches: vi.fn().mockResolvedValue(undefined),
      stage: vi.fn().mockResolvedValue(undefined),
      unstage: vi.fn().mockResolvedValue(undefined),
      discard: vi.fn().mockResolvedValue(undefined),
      openDiff: vi.fn(),
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("bounds mounted rows and reaches the end through a single parent scroller", () => {
    expect(container.querySelectorAll("li").length).toBeGreaterThan(0);
    expect(container.querySelectorAll("li").length).toBeLessThan(60);
    const scroller = container.querySelector<HTMLElement>(".overflow-y-auto")!;
    expect(scroller).not.toBeNull();
    expect(container.querySelectorAll(".overflow-y-auto")).toHaveLength(1);
    act(() => {
      scroller.scrollTop = 2002 * 32 - 320;
      scroller.dispatchEvent(new Event("scroll"));
    });
    // The last one in path order, below the 2000 numbered files.
    expect(container.textContent).toContain("staged.ts");
    expect(container.querySelectorAll("li").length).toBeLessThan(40);
  });

  const row = (name: string) => [...container.querySelectorAll("li")].find((li) => li.textContent?.includes(name))!;
  const click = (text: string) => act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === text)!.click());

  it("opens the diff of what a file has outside the index, else the staged one", async () => {
    useGitStore.setState({
      statusByWorkspace: {
        "/repo": { branch: "main", staged: [{ path: "a.ts", status: "M" }, { path: "b.ts", status: "M" }], unstaged: [{ path: "b.ts", status: "M" }], untracked: [] },
      },
    });
    await act(async () => {});
    expect(container.querySelectorAll("li")).toHaveLength(2);
    // The row unfolds the preview; the whole diff opens from there.
    const openLarge = async (name: string) => {
      await act(async () => row(name).querySelector<HTMLButtonElement>("button[aria-expanded]")!.click());
      await act(async () => [...row(name).querySelectorAll("button")].find((b) => b.textContent === "git.openDiff")!.click());
    };
    await openLarge("a.ts");
    expect(useGitStore.getState().openDiff).toHaveBeenLastCalledWith("/repo", { file: "a.ts", staged: true });
    await openLarge("b.ts");
    expect(useGitStore.getState().openDiff).toHaveBeenLastCalledWith("/repo", { file: "b.ts", staged: false });
    // Nothing outside the index, nothing to discard.
    expect(row("a.ts").querySelector('[aria-label="git.discard"]')).toBeNull();
    expect(row("b.ts").querySelector('[aria-label="git.discard"]')).not.toBeNull();
  });

  it("previews both halves of a file staged in part, without the file headers", async () => {
    const gitDiff = vi.spyOn(ipc, "gitDiff").mockImplementation((_repo, _file, staged) =>
      Promise.resolve(`diff --git a/b.ts b/b.ts\n--- a/b.ts\n+++ b/b.ts\n@@ -1 +1 @@\n-old\n+${staged ? "indexed" : "edited"}\n`),
    );
    useGitStore.setState({
      statusByWorkspace: { "/repo": { branch: "main", staged: [{ path: "b.ts", status: "M" }], unstaged: [{ path: "b.ts", status: "M" }], untracked: [] } },
    });
    await act(async () => {});
    const toggle = () => row("b.ts").querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    await act(async () => toggle().click());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(gitDiff.mock.calls.map((call) => call[2])).toEqual([true, false]);
    expect([...container.querySelectorAll('[data-diff-kind="add"]')].map((l) => l.textContent)).toEqual(["1+indexed", "1+edited"]);
    expect(container.textContent).not.toContain("+++");
    // The same status read again does not read the diff again.
    await act(async () => useGitStore.setState((s) => ({ statusByWorkspace: { "/repo": structuredClone(s.statusByWorkspace["/repo"]) } })));
    expect(gitDiff).toHaveBeenCalledTimes(2);
    await act(async () => toggle().click());
    expect(container.querySelector("[data-diff-kind]")).toBeNull();
  });

  it("says why a preview cannot be read", async () => {
    vi.spyOn(ipc, "gitDiff").mockRejectedValue(new Error("diff failed"));
    await act(async () => row("file-0.ts").querySelector<HTMLButtonElement>("button[aria-expanded]")!.click());
    expect(row("file-0.ts").querySelector('[role="alert"]')!.textContent).toContain("diff failed");
  });

  it("marks the row whose diff is open", () => {
    act(() => useGitStore.setState({ diffView: { workspacePath: "/repo", target: { file: "file-0.ts", staged: false } } }));
    expect([...container.querySelectorAll('li[aria-current="true"]')].map((li) => li.textContent)).toEqual([expect.stringContaining("file-0.ts")]);
    act(() => useGitStore.setState({ diffView: { workspacePath: "/elsewhere", target: { file: "file-0.ts", staged: false } } }));
    expect(container.querySelector('li[aria-current="true"]')).toBeNull();
    act(() => useGitStore.setState({ diffView: null }));
  });

  it("discards a row only after confirmation", async () => {
    act(() => row("file-0.ts").querySelector<HTMLButtonElement>('[aria-label="git.discard"]')!.click());
    expect(useGitStore.getState().discard).not.toHaveBeenCalled();
    await click("confirm");
    expect(useGitStore.getState().discard).toHaveBeenCalledWith("/repo", ["file-0.ts"]);
  });

  it("does not request Git or mount rows while hidden, including workspace switches", () => {
    const refresh = vi.mocked(useGitStore.getState().refresh);
    const loadBranches = vi.mocked(useGitStore.getState().loadBranches);
    refresh.mockClear();
    loadBranches.mockClear();
    const renderSidebar = (panelTab: string, panelCollapsed: boolean, workspacePath = "/repo") => {
      act(() => root.render(
        <ChatSidePanel
          active={{ engine: "dsh", sessionId: null, workspacePath }}
          panelRef={{ current: null }}
          panelWidth={300}
          panelCollapsed={panelCollapsed}
          dragging={null}
          panelTab={panelTab}
          onResizeStart={() => {}}
        />,
      ));
    };
    renderSidebar("files", false);
    renderSidebar("changes", true);
    renderSidebar("changes", true, "/other");
    expect(refresh).not.toHaveBeenCalled();
    expect(loadBranches).not.toHaveBeenCalled();
    expect(container.querySelectorAll("li")).toHaveLength(0);
    renderSidebar("changes", false);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(loadBranches).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll("li").length).toBeGreaterThan(0);
    renderSidebar("files", false);
    act(() => useGitStore.setState({ branchesByWorkspace: { "/repo": [] } }));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll("li")).toHaveLength(0);
    renderSidebar("changes", false, "/other");
    expect(refresh).toHaveBeenLastCalledWith("/other");
    expect(loadBranches).toHaveBeenLastCalledWith("/other");
  });

  it("uses the scrolled row's path, and discard all leaves out what is only staged", async () => {
    const scroller = container.querySelector<HTMLElement>(".overflow-y-auto")!;
    act(() => {
      scroller.scrollTop = 2002 * 32 - 320;
      scroller.dispatchEvent(new Event("scroll"));
    });
    act(() => row("new.ts").querySelector<HTMLButtonElement>('[aria-label="git.discard"]')!.click());
    await click("confirm");
    expect(useGitStore.getState().discard).toHaveBeenCalledWith("/repo", ["new.ts"]);
    await click("header discard all");
    expect(useGitStore.getState().discard).toHaveBeenCalledTimes(1);
    await click("confirm");
    const all = vi.mocked(useGitStore.getState().discard).mock.lastCall?.[1];
    expect(all).toHaveLength(2001);
    expect(all).not.toContain("staged.ts");
  });

  it("preserves the commit draft and folded folders across tab switches and sidebar collapse", () => {
    const render = (panelTab: string, panelCollapsed = false) => act(() => root.render(
      <ChatSidePanel active={{ engine: "dsh", sessionId: null, workspacePath: "/repo" }} panelRef={{ current: null }} panelWidth={300} panelCollapsed={panelCollapsed} dragging={null} panelTab={panelTab} onResizeStart={() => {}} />,
    ));
    useGitStore.setState({ statusByWorkspace: { "/repo": { branch: "main", staged: [], unstaged: [{ path: "src/a.ts", status: "M" }, { path: "b.ts", status: "M" }], untracked: [] } } });
    render("changes");
    act(() => Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "write draft")!.click());
    act(() => container.querySelector<HTMLButtonElement>("li button[aria-expanded]")!.click());
    render("files");
    expect(container.querySelectorAll("li")).toHaveLength(0);
    render("changes");
    expect(container.querySelector("textarea")!.value).toBe("saved draft");
    expect(container.querySelector("li button[aria-expanded]")!.getAttribute("aria-expanded")).toBe("false");
    render("changes", true);
    expect(container.querySelectorAll("li")).toHaveLength(0);
    render("changes");
    expect(container.querySelector("textarea")!.value).toBe("saved draft");
    expect(container.querySelector("li button[aria-expanded]")!.getAttribute("aria-expanded")).toBe("false");
  });

  it("restores the shared scroll position after hiding and keeps all Git subscriptions detached while hidden", () => {
    const originalSubscribe = useGitStore.subscribe;
    let subscriptions = 0;
    vi.spyOn(useGitStore, "subscribe").mockImplementation((listener) => {
      subscriptions++;
      const unsubscribe = originalSubscribe(listener);
      return () => { subscriptions--; unsubscribe(); };
    });
    const render = (visible: boolean) => act(() => root.render(<ChangesPanel key="subscriptions" workspacePath="/repo" repoPath="/repo" visible={visible} />));
    render(false);
    expect(subscriptions).toBe(0);
    expect(container.querySelector("header")).toBeNull();
    expect(container.querySelector("footer")).toBeNull();
    render(true);
    // Status, not-a-repo, error, branches and the open diff.
    expect(subscriptions).toBe(5);
    const scroller = container.querySelector<HTMLElement>(".overflow-y-auto")!;
    act(() => { scroller.scrollTop = 20000; scroller.dispatchEvent(new Event("scroll")); });
    render(false);
    expect(subscriptions).toBe(0);
    expect(container.querySelectorAll("li")).toHaveLength(0);
    act(() => { scroller.scrollTop = 0; scroller.dispatchEvent(new Event("scroll")); });
    render(true);
    expect(scroller.scrollTop).toBe(20000);
    expect(container.querySelectorAll("li").length).toBeGreaterThan(0);
    expect(container.querySelectorAll("li").length).toBeLessThan(60);
  });

  it("retains pending actions and their errors across hiding", async () => {
    let reject!: (error: Error) => void;
    useGitStore.setState({ discard: () => new Promise((_, rejectAction) => { reject = rejectAction; }) });
    act(() => row("file-0.ts").querySelector<HTMLButtonElement>('[aria-label="git.discard"]')!.click());
    await click("confirm");
    expect(container.querySelector("header")!.textContent).toContain("discard pending");
    act(() => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" visible={false} />));
    await act(async () => reject(new Error("discard failed")));
    act(() => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" visible />));
    expect(container.querySelector("header")!.textContent).toContain("discard failed");
    expect(container.querySelector("header")!.textContent).not.toContain("discard pending");
  });

  it("keeps an open discard confirmation in place when a refresh fails meanwhile", () => {
    act(() => row("file-0.ts").querySelector<HTMLButtonElement>('[aria-label="git.discard"]')!.click());
    const confirmOpen = () =>
      [...container.querySelectorAll("button")].some((button) => button.textContent === "confirm");
    expect(confirmOpen()).toBe(true);

    // A failed refresh clears the status; the dialog must not vanish here and
    // resurface with stale paths once the status comes back.
    act(() => useGitStore.setState({
      statusByWorkspace: { "/repo": undefined },
      errorByWorkspace: { "/repo": "status read failed" },
    }));
    expect(container.querySelector('[role="alert"]')!.textContent).toContain("status read failed");
    expect(confirmOpen()).toBe(true);
  });
});

describe("ChangesPanel outside a Git repository", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    useGitStore.setState({
      statusByWorkspace: { "/plain": undefined },
      notRepoByWorkspace: { "/plain": true },
      refresh: vi.fn().mockResolvedValue(undefined),
      loadBranches: vi.fn().mockResolvedValue(undefined),
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<ChangesPanel workspacePath="/plain" repoPath="/plain" />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    useGitStore.setState({ notRepoByWorkspace: {} });
    vi.restoreAllMocks();
  });

  const initButton = () =>
    [...container.querySelectorAll("button")].find((b) => b.textContent === "git.initRepo")!;

  it("initializes the shown workspace and stays busy until init settles", async () => {
    let resolve!: () => void;
    const init = vi.fn(() => new Promise<void>((done) => { resolve = done; }));
    useGitStore.setState({ init });

    expect(container.textContent).toContain("git.notARepo");
    act(() => initButton().click());
    expect(init).toHaveBeenCalledWith("/plain");
    expect(initButton().disabled).toBe(true);
    // A second click while busy must not start another init.
    act(() => initButton().click());
    expect(init).toHaveBeenCalledTimes(1);

    await act(async () => resolve());
    expect(initButton().disabled).toBe(false);
  });

  it("surfaces an init failure in the header and lets the user retry", async () => {
    useGitStore.setState({ init: vi.fn().mockRejectedValue(new Error("permission denied")) });

    await act(async () => initButton().click());

    expect(container.querySelector("header")!.textContent).toContain("permission denied");
    expect(initButton().disabled).toBe(false);
  });
});

describe("ChangesPanel when Git status cannot be read", () => {
  const reason = "Git repository ownership is not trusted: repository path '/locked' is not owned by current user";
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    useGitStore.setState({
      statusByWorkspace: { "/locked": undefined },
      notRepoByWorkspace: { "/locked": false },
      errorByWorkspace: { "/locked": reason },
      refresh: vi.fn().mockResolvedValue(undefined),
      loadBranches: vi.fn().mockResolvedValue(undefined),
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<ChangesPanel workspacePath="/locked" repoPath="/locked" />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    useGitStore.setState({ errorByWorkspace: {}, notRepoByWorkspace: {} });
    vi.restoreAllMocks();
  });

  const body = () => container.querySelector('[role="alert"]');
  const button = (text: string) =>
    [...container.querySelectorAll("button")].find((b) => b.textContent === text)!;

  it("shows the reason in the body instead of an endless loading state", () => {
    expect(body()!.textContent).toContain(reason);
    expect(container.textContent).not.toContain("common.loading");
    expect(container.textContent).not.toContain("git.notARepo");
    // Nothing to commit without a status; the header does not repeat the reason.
    expect(container.querySelector("footer")).toBeNull();
    expect(container.querySelector("header")!.textContent).not.toContain(reason);
  });

  it("retries the status read and stays busy until it settles", async () => {
    let resolve!: () => void;
    const refresh = vi.fn(() => new Promise<void>((done) => { resolve = done; }));
    useGitStore.setState({ refresh });

    act(() => button("git.retryStatus").click());
    expect(refresh).toHaveBeenCalledWith("/locked", true);
    expect(button("git.retryStatus").disabled).toBe(true);

    await act(async () => resolve());
    expect(button("git.retryStatus").disabled).toBe(false);
  });

  it("keeps the reason when an unrelated action error is dismissed", async () => {
    await act(async () => button("header pull").click());
    expect(container.querySelector("header")!.textContent).toContain("pull failed");

    act(() => button("dismiss error").click());

    expect(container.querySelector("header")!.textContent).not.toContain("pull failed");
    expect(useGitStore.getState().errorByWorkspace["/locked"]).toBe(reason);
    expect(body()!.textContent).toContain(reason);
  });
});
