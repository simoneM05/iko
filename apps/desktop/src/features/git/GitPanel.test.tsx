import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import { ipc, type CommitInfo, type GitFileEntry, type GitStatus } from "@thock/ipc";
import { githubLogin, initials } from "@thock/git/features/git/panel/AuthorAvatar";
import { useCommitDrafts } from "@thock/git/features/git/panel/commit-drafts";
import { GitPanel } from "@thock/git/features/git/panel/GitPanel";
import { useGitStore } from "@thock/git/features/git/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const commit = (id: string, more: Partial<CommitInfo> = {}): CommitInfo => ({
  id: id.repeat(40), summary: `commit ${id}`, body: "", author: "Ada Byron", email: "ada@example.com", authoredAt: 0, committedAt: 0, parents: [], refs: [], unpushed: false, ...more,
});
const file = (path: string, more: Partial<GitFileEntry> = {}): GitFileEntry => ({ path, status: "modified", additions: 1, deletions: 1, ...more });
const status = (unstaged: GitFileEntry[], more: Partial<GitStatus> = {}): GitStatus => ({ branch: "main", ahead: 0, behind: 0, staged: [], unstaged, untracked: [], ...more });
const PATCH = "@@ -1 +1 @@\n-old line\n+new line\n";

describe("the Git panel", () => {
  let container: HTMLDivElement;
  let root: Root;
  const git = {
    refresh: vi.fn(), loadBranches: vi.fn(), stage: vi.fn(), unstage: vi.fn(), discard: vi.fn(), commit: vi.fn(), push: vi.fn(), init: vi.fn(), branchAt: vi.fn(),
  };
  let log: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    // Only the scrollers have a height: every row of a small list is drawn.
    const tall = function (this: HTMLElement) { return this.className.includes("overflow-y-auto") ? 3000 : 0; };
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(tall);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(440);
    for (const fn of Object.values(git)) fn.mockReset().mockResolvedValue(undefined);
    log = vi.spyOn(ipc, "gitLog").mockResolvedValue({ commits: [commit("a", { refs: [{ name: "main", kind: "head" }] }), commit("b")], more: false }) as unknown as typeof log;
    useCommitDrafts.setState({ byRepo: {} });
    useGitStore.setState({ statusByWorkspace: { "/repo": status([file("a.ts"), file("b.ts")]) }, notRepoByWorkspace: {}, errorByWorkspace: {}, branchesByWorkspace: {}, ...git });
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const render = (visible = true) => act(async () => root.render(<GitPanel workspacePath="/repo" visible={visible} onClose={() => {}} />));
  const setStatus = (next: GitStatus | undefined, more: object = {}) => act(async () => useGitStore.setState({ statusByWorkspace: { "/repo": next }, ...more }));
  const named = <E extends HTMLElement>(name: string, selector = "button") =>
    [...document.body.querySelectorAll<E>(selector)].find((el) => el.getAttribute("aria-label") === name || el.textContent === name);
  const click = (name: string, selector?: string) => act(async () => named(name, selector)!.click());
  const box = () => container.querySelector("textarea")!;
  const typeIn = (field: HTMLInputElement | HTMLTextAreaElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const answer = () => act(async () => [...document.body.querySelectorAll<HTMLElement>("[role=dialog] button,[role=alertdialog] button")].at(-1)!.click());
  const diff = () => container.querySelector('section[aria-label="Diff"]');
  const pause = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

  it("reads nothing while it is hidden, and everything again when it opens", async () => {
    await render(false);
    expect(git.refresh).not.toHaveBeenCalled();
    await setStatus(status([file("a.ts")]));
    expect(log).not.toHaveBeenCalled();
    await render(true);
    expect(git.refresh.mock.calls).toEqual([["/repo", true]]);
    expect(log.mock.calls).toEqual([["/repo", 60, true, ""]]);
    await render(false);
    await setStatus(status([]));
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("commits every file but the ones taken out, also after a refresh brings more", async () => {
    await render();
    await click("a.ts", "[role=checkbox]");
    await setStatus(status([file("a.ts"), file("b.ts"), file("c.ts")]));
    expect(named("a.ts", "[role=checkbox]")!.getAttribute("aria-checked")).toBe("false");
    // A failed read in between loses nothing.
    await setStatus(undefined, { errorByWorkspace: { "/repo": "boom" } });
    await setStatus(status([file("a.ts"), file("b.ts"), file("c.ts")]), { errorByWorkspace: {} });
    await typeIn(box(), "fix it");
    await act(async () => void box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })));
    expect(git.stage).toHaveBeenCalledWith("/repo", ["b.ts", "c.ts"]);
    expect(git.commit).toHaveBeenCalledWith("/repo", "fix it");
    expect(box().value).toBe("");
  });

  it("asks before it unstages or discards", async () => {
    await setStatus(status([file("b.ts")], { staged: [file("a.ts")] }));
    await render();
    await click("a.ts", "[role=checkbox]");
    await click("b.ts", "[role=checkbox]");
    await typeIn(box(), "b only");
    await click("Commit");
    expect(git.unstage).not.toHaveBeenCalled();
    expect(git.commit).not.toHaveBeenCalled();
    await answer();
    expect(git.unstage).toHaveBeenCalledWith("/repo", ["a.ts"]);
    expect(git.commit).toHaveBeenCalledWith("/repo", "b only");
    await click("Discard changes");
    expect(git.discard).not.toHaveBeenCalled();
    await answer();
    expect(git.discard).toHaveBeenCalledWith("/repo", ["b.ts"]);
  });

  it("shows one folder at a time when the files are many", async () => {
    const many = [...Array.from({ length: 8 }, (_, i) => file(`one/a${i}.ts`)), ...Array.from({ length: 8 }, (_, i) => file(`two/b${i}.ts`))];
    await setStatus(status(many));
    await render();
    expect(container.textContent).toContain("a0.ts");
    expect(container.textContent).not.toContain("b0.ts");
    await click("Expand folder two");
    expect(container.textContent).toContain("b0.ts");
    expect(container.textContent).not.toContain("a0.ts");
  });

  it("a commit unfolds in place; a file of it opens the diff of them all, and a huge one waits", async () => {
    const files = vi.spyOn(ipc, "gitCommitFiles").mockResolvedValue({ files: [file("src/x.ts"), file("src/big.ts", { additions: 1590, deletions: 0 })], total: 2 });
    const read = vi.spyOn(ipc, "gitCommitDiff").mockResolvedValue(PATCH);
    await render();
    await click("commit b");
    const id = "b".repeat(40);
    expect(files).toHaveBeenCalledWith("/repo", id);
    expect(diff()).toBeNull();
    await act(async () => container.querySelector<HTMLElement>('button[title="src/x.ts"]')!.click());
    expect(read.mock.calls).toEqual([["/repo", id, "src/x.ts"]]);
    // Its colours are loaded with the first diff.
    await act(async () => void (await import("@thock/files/features/files/code-colors")));
    await vi.waitFor(() => act(async () => expect(diff()!.textContent).toContain("new line")));
    expect(diff()!.textContent).toContain("1,590 lines");
    expect(container.querySelector("[aria-current]")!.getAttribute("title")).toBe("src/x.ts");
    await click("Show diff");
    expect(read).toHaveBeenLastCalledWith("/repo", id, "src/big.ts");
    await act(async () => container.querySelector<HTMLElement>('button[title="src/big.ts"]')!.click());
    expect(container.querySelector("[aria-current]")!.getAttribute("title")).toBe("src/big.ts");
  });

  it("Esc closes the diff before the panel, and a diff that cannot be read says why", async () => {
    vi.spyOn(ipc, "gitDiff").mockRejectedValue(new Error("diff failed"));
    await render();
    await act(async () => container.querySelector<HTMLElement>('button[title="a.ts"]')!.click());
    expect(diff()!.textContent).toContain("diff failed");
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => void document.body.dispatchEvent(esc));
    expect(esc.defaultPrevented).toBe(true);
    expect(diff()).toBeNull();
    const again = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => void document.body.dispatchEvent(again));
    expect(again.defaultPrevented).toBe(false);
  });

  it("the diff follows the files, and closes with the last change", async () => {
    const read = vi.spyOn(ipc, "gitDiff").mockResolvedValue(PATCH);
    await render();
    await act(async () => container.querySelector<HTMLElement>('button[title="a.ts"]')!.click());
    const before = read.mock.calls.length;
    read.mockResolvedValue("@@ -1 +1 @@\n-old line\n+newer line\n");
    await setStatus(status([file("a.ts")]));
    expect(read.mock.calls.length).toBeGreaterThan(before);
    expect(diff()!.textContent).toContain("newer line");
    await setStatus(status([]));
    expect(diff()).toBeNull();
    expect(container.textContent).toContain("No changes");
  });

  it("a search finds files and commits, and drops the answer to an older one", async () => {
    await render();
    expect(container.querySelector("circle[data-head]")).not.toBeNull();
    const answers: ((ids: string[]) => void)[] = [];
    log.mockImplementation(() => new Promise((resolve) => answers.push((ids) => resolve({ commits: ids.map((id) => commit(id)), more: false }))));
    await click("Find files and commits");
    const field = container.querySelector<HTMLInputElement>('input[aria-label="Find files and commits"]')!;
    await typeIn(field, "a");
    await pause(200);
    await typeIn(field, "a.t");
    await pause(200);
    expect(log).toHaveBeenLastCalledWith("/repo", 60, true, "a.t");
    await act(async () => answers[1](["c"]));
    await act(async () => answers[0](["d"]));
    expect(container.textContent).toContain("commit c");
    expect(container.textContent).not.toContain("commit d");
    expect(container.querySelector('button[title="a.ts"]')).not.toBeNull();
    expect(container.querySelector('button[title="b.ts"]')).toBeNull();
    expect(container.querySelector("circle[data-head]")).toBeNull();
  });

  it("keeps a message that was not sent", async () => {
    await render();
    await typeIn(box(), "half a thought");
    act(() => root.unmount());
    root = createRoot(container);
    await render();
    expect(box().value).toBe("half a thought");
  });

  it("says what failed, offers a repository where there is none, and a second try", async () => {
    git.push.mockRejectedValue(new Error("rejected by the remote"));
    await render();
    await click("Push");
    expect(container.querySelector("[role=alert]")!.textContent).toContain("rejected by the remote");
    await setStatus(undefined, { errorByWorkspace: { "/repo": "not readable" } });
    expect(container.textContent).toContain("not readable");
    await click("Try again");
    expect(git.refresh).toHaveBeenLastCalledWith("/repo", true);
    await setStatus(undefined, { errorByWorkspace: {}, notRepoByWorkspace: { "/repo": true } });
    await click("Initialize Git repository");
    expect(git.init).toHaveBeenCalledWith("/repo");
  });

  it("has the message written on a click, can stop it, and never replaces the user's words", async () => {
    vi.spyOn(ipc, "gitDiff").mockResolvedValue(PATCH);
    const cancel = vi.spyOn(ipc, "contextSummaryCancel").mockResolvedValue(undefined);
    const answers: ((text: string) => void)[] = [];
    const ask = vi.spyOn(ipc, "commitMessage").mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    await render();
    await click("b.ts", "[role=checkbox]");
    expect(ask).not.toHaveBeenCalled();
    await click("Write the message");
    const [material, id] = ask.mock.calls[0];
    expect(material).toContain("commit a");
    expect(material).toContain("+new line");
    expect(material).not.toContain("b.ts");
    await click("Stop writing");
    expect(cancel).toHaveBeenCalledWith(id);
    await act(async () => answers[0]("too late"));
    expect(box().value).toBe("");
    await click("Write the message");
    await act(async () => answers[1]("Fix the line\n"));
    expect(box().value).toBe("Fix the line");
    await typeIn(box(), "mine");
    expect(named<HTMLButtonElement>("Empty the box to have the message written")!.disabled).toBe(true);
  });

  it("starts a branch from a commit", async () => {
    await render();
    await click("New branch from here");
    const field = document.body.querySelector<HTMLInputElement>("[role=dialog] input")!;
    await typeIn(field, "retry");
    await act(async () => field.form!.requestSubmit());
    expect(git.branchAt).toHaveBeenCalledWith("/repo", "retry", "a".repeat(40));
  });
});

it("a picture is asked only for an address GitHub gave, and the rest are initials", () => {
  expect(githubLogin("123+ada-b@users.noreply.github.com")).toBe("ada-b");
  expect(githubLogin("ada@users.noreply.github.com")).toBe("ada");
  expect(githubLogin("ada@example.com")).toBeNull();
  expect(githubLogin("ada@users.noreply.github.com.evil.io")).toBeNull();
  expect([initials("Ada King Byron"), initials("ada"), initials(" ")]).toEqual(["AB", "A", "?"]);
});
