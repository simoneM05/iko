import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import { ipc, type CommitInfo, type CommitRef, type GitFileEntry, type GitStatus } from "@thock/ipc";
import { useCommitDrafts } from "@thock/git/features/git/panel/commit-drafts";
import { GitPage } from "@thock/git/features/git/panel/GitPage";
import { GitReader } from "@thock/git/features/git/panel/GitReader";
import { useDoing } from "@thock/git/features/git/panel/moves";
import { read, stopReading, useReading } from "@thock/git/features/git/panel/reading";
import type { Work } from "@thock/git/features/git/panel/work";
import { useGitStore } from "@thock/git/features/git/store";
import { MenuHost } from "@thock/ui/components/menu-host";
import type { ProjectPlace } from "@thock/workbench/project-places";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const id = (letter: string) => letter.repeat(40);
const commit = (letter: string, parents: string, refs: CommitRef[] = [], more: Partial<CommitInfo> = {}): CommitInfo => ({
  id: id(letter), summary: `commit ${letter}`, body: "", author: "Ada Byron", email: "ada@example.com", authoredAt: Date.now(), committedAt: Date.now(), parents: [...parents].map(id), refs, unpushed: false, ...more,
});
const here = (name: string): CommitRef => ({ name, kind: "branch" });
const there = (name: string): CommitRef => ({ name: `origin/${name}`, kind: "remote" });
const file = (path: string, more: Partial<GitFileEntry> = {}): GitFileEntry => ({ path, status: "modified", additions: 1, deletions: 1, ...more });
const status = (branch: string, unstaged: GitFileEntry[] = [], more: Partial<GitStatus> = {}): GitStatus => ({ branch, ahead: 0, behind: 0, staged: [], unstaged, untracked: [], ...more });
const place = (path: string, more: Partial<ProjectPlace> = {}): ProjectPlace => ({ path, name: path.slice(1), project: path, worktree: false, branch: null, listed: true, missing: false, ...more });
const PATCH = "@@ -1 +1 @@\n-old line\n+new line\n";

/** main has loose files, "mine" two commits to push from its worktree, "sent" is
 *  on the remote, "old" is merged, "theirs" is only on the remote. */
const COMMITS = [
  commit("a", "be", [{ name: "main", kind: "head" }, there("main")]),
  commit("c", "d", [here("mine")], { unpushed: true }),
  commit("d", "b", [], { unpushed: true }),
  commit("f", "b", [here("sent"), there("sent")]),
  commit("1", "b", [there("theirs")], { author: "Grace Hopper" }),
  commit("e", "b", [here("old")]),
  commit("b", "", [{ name: "v1", kind: "tag" }]),
];
const PLACES = [place("/repo"), place("/wt", { project: "/repo", worktree: true, branch: "mine" })];

describe("the Git page", () => {
  let container: HTMLDivElement;
  let root: Root;
  const git = {
    refresh: vi.fn(), fetch: vi.fn(), push: vi.fn(), pull: vi.fn(), change: vi.fn(), checkout: vi.fn(), addBranch: vi.fn(), deleteBranch: vi.fn(), stashApply: vi.fn(), stashDrop: vi.fn(),
    loadBranches: vi.fn(), stage: vi.fn(), unstage: vi.fn(), discard: vi.fn(), commit: vi.fn(), init: vi.fn(),
  };

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    HTMLElement.prototype.scrollTo ??= () => {};
    vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    const tall = function (this: HTMLElement) { return this.className.includes("overflow-y-auto") ? 3000 : 0; };
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(tall);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(tall);
    for (const fn of Object.values(git)) fn.mockReset().mockResolvedValue(undefined);
    git.change.mockImplementation((_path: string, action: () => Promise<unknown>) => action());
    vi.spyOn(ipc, "gitLog").mockImplementation(async (path) => ({ commits: path === "/two" ? [commit("9", "", [{ name: "main", kind: "head" }, there("main")])] : COMMITS, more: false }));
    vi.spyOn(ipc, "gitStashList").mockResolvedValue([]);
    vi.spyOn(ipc, "gitCommitFiles").mockImplementation(async (_path, of) => ({ files: [file(of.startsWith("compare:") ? "src/all.ts" : `src/${of[0]}.ts`)], total: 1 }));
    vi.spyOn(ipc, "gitCommitDiff").mockResolvedValue(PATCH);
    useCommitDrafts.setState({ byRepo: {} });
    useDoing.setState({}, true);
    stopReading();
    useGitStore.setState({
      statusByWorkspace: { "/repo": status("main", [file("a.ts"), file("b.ts")]), "/wt": status("mine", [], { ahead: undefined }), "/two": status("main") },
      notRepoByWorkspace: {}, errorByWorkspace: {}, branchesByWorkspace: {}, ...git,
    });
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    stopReading();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function Screen({ places, works }: { places: ProjectPlace[]; works: Work[] }) {
    const now = useReading((s) => s.now);
    return <><GitPage places={places} works={works} onRead={read} />{now && <div data-reader><GitReader reading={now} works={works} onClose={stopReading} /></div>}<MenuHost fallback={() => null} /></>;
  }
  const render = (places = PLACES, works: Work[] = []) => act(async () => root.render(<Screen places={places} works={works} />));
  const group = (name: string, within: ParentNode = container) => within.querySelector<HTMLElement>(`section[aria-label="${name}"]`);
  const row = (branch: string) => container.querySelector<HTMLElement>(`[data-branch$=" ${branch}"] [data-git-row]`)!;
  const reader = () => container.querySelector<HTMLElement>("[data-reader]");
  const named = <E extends HTMLElement>(name: string, within: ParentNode = document.body, selector = "button,[role=menuitem]") =>
    [...within.querySelectorAll<E>(selector)].find((el) => el.getAttribute("aria-label") === name || el.textContent === name);
  const press = (el: HTMLElement | undefined) => act(async () => el!.click());
  const rightClick = (el: HTMLElement) => act(async () => void el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })));
  const typeIn = (field: HTMLInputElement | HTMLTextAreaElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const answer = () => act(async () => [...document.body.querySelectorAll<HTMLElement>("[role=dialog] button,[role=alertdialog] button")].at(-1)!.click());
  const pause = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

  describe("the list of the branches", () => {
    it("puts each branch under what it needs next", async () => {
      await render();
      expect(group("To commit")!.textContent).toContain("main");
      expect(group("To push")!.textContent).toContain("mine");
      expect(group("Ready for a PR")!.textContent).toContain("sent");
      expect(group("From others")!.textContent).toContain("theirs");
      expect(group("From others")!.textContent).toContain("Grace Hopper");
      expect(group("Merged")!.textContent).toBe("1 branch merged");
      expect(git.refresh.mock.calls).toEqual([["/repo", true], ["/wt", true]]);
    });

    it("says which agent is at work on a branch", async () => {
      await render(PLACES, [{ path: "/wt", title: "Fix the login", engine: "codex", working: true }]);
      expect(group("Working")!.textContent).toContain("mine");
      expect(group("To push")).toBeNull();
    });

    it("shows one project when it is chosen, and that one even when it is up to date", async () => {
      await render([...PLACES, place("/two")]);
      expect(container.textContent).toContain("repo");
      const scope = [...container.querySelectorAll<HTMLElement>("button")].find((el) => el.getAttribute("aria-label")?.startsWith("Projects"))!;
      await act(async () => void scope.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      await press([...document.body.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((el) => el.textContent!.includes("two")));
      expect(group("To commit")).toBeNull();
      expect(group("Up to date")!.textContent).toContain("main");
    });

    it("a project that cannot be read says why and leaves the others alone", async () => {
      useGitStore.setState((s) => ({ statusByWorkspace: { ...s.statusByWorkspace, "/two": undefined }, errorByWorkspace: { "/two": "index locked" } }));
      await render([...PLACES, place("/two")]);
      const failed = container.querySelector<HTMLElement>('[title="index locked"]')!;
      expect(failed.textContent).toBe("twoTry again");
      expect(group("To commit")).not.toBeNull();
      git.refresh.mockClear();
      await press(failed);
      expect(git.refresh).toHaveBeenCalledWith("/two", true);
    });

    it("fetch spins while it runs and ends with a check, only if every project answered", async () => {
      let done = () => {};
      git.fetch.mockImplementation(() => new Promise<void>((resolve) => { done = resolve; }));
      await render();
      const button = () => named<HTMLButtonElement>("Fetch")!;
      const spins = () => button().querySelector(".animate-refresh-spin") !== null;
      const checked = () => button().querySelectorAll("svg")[1]!.getAttribute("class")!.includes("opacity-100");
      await press(button());
      expect(git.fetch).toHaveBeenCalledWith("/repo");
      expect([spins(), button().disabled, checked()]).toEqual([true, true, false]);
      await act(async () => done());
      await pause(700);
      expect([spins(), button().disabled, checked()]).toEqual([false, false, true]);
      git.fetch.mockRejectedValue(new Error("no network"));
      await press(button());
      await pause(700);
      expect([spins(), button().disabled, checked()]).toEqual([false, false, false]);
    });

    it("a branch that is pushed goes to its new group and is pointed out there", async () => {
      await render();
      await pause(1300);
      const pushed = COMMITS.map((one) => (one.id === id("c") ? { ...one, refs: [here("mine"), there("mine")] } : one));
      vi.mocked(ipc.gitLog).mockResolvedValue({ commits: pushed, more: false });
      await act(async () => useGitStore.setState((s) => ({ statusByWorkspace: { ...s.statusByWorkspace, "/wt": status("mine") } })));
      expect(group("Ready for a PR")!.textContent).toContain("mine");
      expect(row("mine").className).toContain("k-row-flash");
      expect(row("sent").className).not.toContain("k-row-flash");
    });

    it("asks before it deletes, and never offers it for a branch in a folder", async () => {
      await render();
      await rightClick(row("mine"));
      expect(named("Delete branch")).toBeUndefined();
      await rightClick(row("sent"));
      await press(named("Delete branch"));
      expect(git.deleteBranch).not.toHaveBeenCalled();
      await answer();
      expect(git.deleteBranch).toHaveBeenCalledWith("/repo", "sent");
    });

    it("deletes the merged branches together, after asking", async () => {
      await render();
      await rightClick(group("Merged")!.querySelector<HTMLElement>("[data-git-row]")!);
      await press(named("Delete 1 branch…"));
      expect(git.deleteBranch).not.toHaveBeenCalled();
      await answer();
      expect(git.deleteBranch.mock.calls).toEqual([["/repo", "old"]]);
    });

    it("checks out a branch of someone else", async () => {
      await render();
      await rightClick(row("theirs"));
      await press(named("Check out"));
      expect(git.checkout).toHaveBeenCalledWith("/repo", "origin/theirs");
    });

    it("force push asks first, and runs in the folder of the branch", async () => {
      const force = vi.spyOn(ipc, "gitForcePush").mockResolvedValue(undefined as never);
      await render();
      await rightClick(row("main"));
      await press(named("Force push"));
      expect(force).not.toHaveBeenCalled();
      await answer();
      expect(force).toHaveBeenCalledWith("/repo");
    });

    it("an interactive rebase goes from the oldest commit, in the order chosen", async () => {
      const steps = vi.spyOn(ipc, "gitRebaseSteps").mockResolvedValue(undefined as never);
      await render();
      await rightClick(row("mine"));
      await press(named("Interactive rebase…"));
      const dialog = document.body.querySelector("[role=dialog]")!;
      expect([...dialog.querySelectorAll("li")].map((li) => li.textContent!.includes("commit d"))).toEqual([true, false]);
      await press([...dialog.querySelectorAll<HTMLElement>('[aria-label="Move down"]')][0]);
      await press(named("Start rebase"));
      expect(steps).toHaveBeenCalledWith("/wt", [{ id: id("c"), action: "pick" }, { id: id("d"), action: "pick" }]);
    });
  });

  describe("the window of a branch", () => {
    it("opens on a press, and closes on another or with Esc", async () => {
      await render();
      await press(row("mine"));
      expect(reader()!.querySelector("h2")!.textContent).toBe("mine");
      expect(row("mine").getAttribute("aria-current")).toBe("true");
      await press(row("mine"));
      expect(reader()).toBeNull();
      await press(row("mine"));
      await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })));
      expect(reader()).toBeNull();
    });

    it("Esc closes the menu over it first", async () => {
      await render();
      await press(row("mine"));
      await press(named("More actions", reader()!));
      expect(document.querySelector("[role=menu]")).not.toBeNull();
      await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
      expect(reader()).not.toBeNull();
    });

    it("has the files of the branch and its commits, each with its diff", async () => {
      await render();
      await press(row("mine"));
      expect(reader()!.querySelector("[data-file]")!.getAttribute("title")).toBe("src/all.ts");
      expect(reader()!.textContent).toContain("new line");
      await press([...reader()!.querySelectorAll<HTMLElement>("button[aria-pressed]")].find((el) => el.textContent === "Commits2"));
      const shown = [...group("Not pushed", reader()!)!.querySelectorAll<HTMLElement>("[data-commit]")];
      expect(shown.map((el) => el.title)).toEqual(["commit c", "commit d"]);
      expect(reader()!.textContent).toContain("ccccccc");
      await press(shown[1]);
      expect(reader()!.querySelector("[data-commit][aria-current]")!.getAttribute("title")).toBe("commit d");
      expect(reader()!.querySelector('section[aria-label="src/d.ts"]')!.textContent).toContain("new line");
    });

    it("pushes from its foot, and says it is pushing", async () => {
      let done = () => {};
      git.push.mockImplementation(() => new Promise<void>((resolve) => { done = resolve; }));
      await render();
      await press(row("mine"));
      expect(reader()!.textContent).toContain("2 commits to push");
      await press(named("Publish", reader()!));
      expect(git.push).toHaveBeenCalledWith("/wt");
      expect(named<HTMLButtonElement>("Pushing…", reader()!)!.disabled).toBe(true);
      expect(row("mine").textContent).toContain("Pushing…");
      await act(async () => done());
      expect(named("Publish", reader()!)).toBeDefined();
    });

    it("commits the files that are ticked", async () => {
      await render();
      await press(row("main"));
      await press(named("a.ts", reader()!, "[role=checkbox]"));
      await typeIn(reader()!.querySelector("textarea")!, "fix b");
      await press(named("Commit", reader()!));
      expect(git.stage).toHaveBeenCalledWith("/repo", ["b.ts"]);
      expect(git.commit).toHaveBeenCalledWith("/repo", "fix b");
    });

    it("amends the last commit with them, keeping its message", async () => {
      const amend = vi.spyOn(ipc, "gitAmend").mockResolvedValue(undefined as never);
      await render();
      await press(row("main"));
      await act(async () => void named("More ways to commit", reader()!)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      await press(named("Amend last commit"));
      expect(git.stage).toHaveBeenCalledWith("/repo", ["a.ts", "b.ts"]);
      expect(amend.mock.calls[0]![0]).toBe("/repo");
      expect(git.commit).not.toHaveBeenCalled();
    });

    it("undoes the last commit and keeps its files", async () => {
      const reset = vi.spyOn(ipc, "gitReset").mockResolvedValue(undefined as never);
      await render();
      await rightClick(row("mine"));
      await press(named("Undo last commit"));
      expect(reset.mock.calls).toEqual([["/wt", id("d"), "soft"]]);
    });

    it("a hard reset to a commit asks first", async () => {
      const reset = vi.spyOn(ipc, "gitReset").mockResolvedValue(undefined as never);
      await render();
      await press(row("mine"));
      await press([...reader()!.querySelectorAll<HTMLElement>("button[aria-pressed]")].find((el) => el.textContent === "Commits2"));
      await rightClick(reader()!.querySelector<HTMLElement>('[data-commit][title="commit d"]')!);
      await press(named("Reset mine to here"));
      await press(named("Hard: throw the changes away"));
      expect(reset).not.toHaveBeenCalled();
      await answer();
      expect(reset).toHaveBeenCalledWith("/wt", id("d"), "hard");
    });

    it("a huge file waits for a press, and a failed read says so", async () => {
      vi.mocked(ipc.gitCommitFiles).mockResolvedValue({ files: [file("big.ts", { additions: 90_000 })], total: 1 });
      vi.mocked(ipc.gitCommitDiff).mockClear().mockRejectedValue(new Error("object missing"));
      await render();
      await press(row("mine"));
      expect(ipc.gitCommitDiff).not.toHaveBeenCalled();
      await press(named("Show diff", reader()!));
      expect(reader()!.querySelector("p[role=alert]")!.textContent).toContain("object missing");
    });
  });

  describe("what is under the branches", () => {
    it("the tree opens a commit, and Back returns to it", async () => {
      await render();
      await press(named("Commit tree"));
      await press([...reader()!.querySelectorAll<HTMLElement>("li button")].find((el) => el.textContent!.includes("commit f")));
      expect(reader()!.querySelector("h2")!.textContent).toBe("commit f");
      await press(named("Back", reader()!));
      expect(useReading.getState().now).toMatchObject({ kind: "log", of: "all" });
    });

    it("a stash can be taken back or dropped, and dropping asks", async () => {
      vi.mocked(ipc.gitStashList).mockResolvedValue([{ id: id("7"), message: "half done", branch: "mine", createdAt: Date.now() } as never]);
      await render();
      await press(group("Stashes")!.querySelector<HTMLElement>("button")!);
      await press([...group("Stashes")!.querySelectorAll<HTMLElement>("li [data-git-row]")][0]);
      await press(named("Drop", reader()!));
      expect(git.stashDrop).not.toHaveBeenCalled();
      await answer();
      expect(git.stashDrop).toHaveBeenCalledWith("/repo", id("7"));
    });

    it("the reflog opens from the menu of a branch", async () => {
      vi.spyOn(ipc, "gitReflog").mockResolvedValue([{ id: id("d"), text: "commit: something lost", at: Date.now() } as never]);
      await render();
      await rightClick(row("mine"));
      await press(named("Reflog"));
      expect(ipc.gitReflog).toHaveBeenCalledWith("/wt");
      expect(reader()!.textContent).toContain("something lost");
    });
  });
});
