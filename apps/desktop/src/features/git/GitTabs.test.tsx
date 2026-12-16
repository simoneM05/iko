import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import { ChangesPanel } from "@thock/git/features/git/ChangesPanel";
import { useGitStore } from "@thock/git/features/git/store";
import { ipc, type CommitInfo, type GitStatus } from "@thock/ipc";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const commit = (id: string, more: Partial<CommitInfo> = {}): CommitInfo => ({
  id: id.repeat(40), summary: `commit ${id}`, body: "", author: "Ada", email: "ada@example.com", authoredAt: 0, committedAt: 0, parents: [], refs: [], unpushed: false, ...more,
});
const status = (): GitStatus => ({ branch: "main", ahead: 0, behind: 0, staged: [], unstaged: [{ path: "a.ts", status: "modified" }, { path: "b.ts", status: "modified" }], untracked: [] });

describe("History and Stash tabs", () => {
  let container: HTMLDivElement;
  let root: Root;
  const branchAt = vi.fn();
  const stashSave = vi.fn();
  const stashApply = vi.fn();
  const stashDrop = vi.fn();
  const openDiff = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    for (const fn of [branchAt, stashSave, stashApply, stashDrop]) fn.mockReset().mockResolvedValue(undefined);
    openDiff.mockReset();
    useGitStore.setState({
      statusByWorkspace: { "/repo": status() },
      refresh: vi.fn().mockResolvedValue(undefined),
      loadBranches: vi.fn().mockResolvedValue(undefined),
      branchAt, stashSave, stashApply, stashDrop, openDiff,
    });
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  const button = (text: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.startsWith(text) || b.getAttribute("aria-label") === text)!;
  const click = (text: string) => act(async () => button(text).click());
  const type = (label: string, value: string) =>
    act(async () => {
      const field = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  async function open(tab: string) {
    await act(async () => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));
    const trigger = [...container.querySelectorAll("[role=tab]")].find((t) => t.textContent?.startsWith(tab))!;
    await act(async () => void trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
  }

  it("reads the log only when shown, again when the repository changes, and pages it", async () => {
    const log = vi.spyOn(ipc, "gitLog").mockResolvedValue({ commits: [commit("a", { unpushed: true }), commit("b")], more: true });
    await act(async () => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));
    expect(log).not.toHaveBeenCalled();
    await open("History");
    expect(log.mock.calls).toEqual([["/repo", 60, false, ""]]);
    expect(container.querySelectorAll("[aria-label='Not pushed yet']").length).toBe(1);
    expect(container.querySelector("textarea")).toBeNull();
    await act(async () => useGitStore.setState({ statusByWorkspace: { "/repo": status() } }));
    expect(log).toHaveBeenCalledTimes(2);
    await click("Show older ones");
    expect(log).toHaveBeenLastCalledWith("/repo", 120, false, "");
    await click("All branches");
    expect(log).toHaveBeenLastCalledWith("/repo", 60, true, "");
    expect(container.querySelector("li svg circle")).not.toBeNull();
    await type("Find a message, author or id…", "fix");
    expect(log).toHaveBeenLastCalledWith("/repo", 60, true, "fix");
    expect(container.querySelector("li svg circle")).toBeNull();
  });

  it("a late answer to an older search is dropped", async () => {
    const answers: ((ids: string[]) => void)[] = [];
    vi.spyOn(ipc, "gitLog").mockImplementation(() => new Promise((resolve) => answers.push((ids) => resolve({ commits: ids.map((id) => commit(id)), more: false }))));
    await open("History");
    await type("Find a message, author or id…", "b");
    await act(async () => answers[1](["b"]));
    await act(async () => answers[0](["a"]));
    expect(container.textContent).toContain("commit b");
    expect(container.textContent).not.toContain("commit a");
  });

  it("an unfolded commit shows all of it, its files and their diffs", async () => {
    const a = commit("a", { body: "why it was done", parents: ["b".repeat(40)], committer: "GitHub", refs: [{ name: "main", kind: "head" }, { name: "v1", kind: "tag" }] });
    vi.spyOn(ipc, "gitLog").mockResolvedValue({ commits: [a], more: false, webUrl: "https://github.com/o/r" });
    vi.spyOn(ipc, "gitCommitFiles").mockResolvedValue({ files: [{ path: "src/x.ts", status: "modified", additions: 1, deletions: 1 }], total: 3 });
    const diff = vi.spyOn(ipc, "gitCommitDiff").mockResolvedValue("@@ -1 +1 @@\n-old line\n+new line\n");
    await open("History");
    await click("commit a");
    for (const text of ["why it was done", "Ada <ada@example.com>", "GitHub", a.id, "bbbbbbb", "v1", "and 2 more files"]) expect(container.textContent).toContain(text);
    expect(diff).not.toHaveBeenCalled();
    await act(async () => [...container.querySelectorAll<HTMLElement>("li li button")].find((b) => b.textContent?.includes("x.ts"))!.click());
    expect(diff).toHaveBeenCalledWith("/repo", a.id, "src/x.ts");
    expect(container.textContent).toContain("new line");
    await click("Open large");
    expect(openDiff).toHaveBeenCalledWith("/repo", { file: "src/x.ts", staged: false, commit: a.id });
  });

  it("starts a branch from a commit", async () => {
    vi.spyOn(ipc, "gitLog").mockResolvedValue({ commits: [commit("a")], more: false });
    vi.spyOn(ipc, "gitCommitFiles").mockResolvedValue({ files: [], total: 0 });
    await open("History");
    await click("commit a");
    await click("New branch from here");
    const field = container.querySelector<HTMLInputElement>("li input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "retry");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => field.form!.requestSubmit());
    expect(branchAt).toHaveBeenCalledWith("/repo", "retry", "a".repeat(40));
  });

  it("puts aside everything, or only the files ticked", async () => {
    vi.spyOn(ipc, "gitStashList").mockResolvedValue([]);
    await act(async () => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));
    await act(async () => container.querySelector<HTMLElement>('[role=checkbox][aria-label="a.ts"]')!.click());
    await open("Stash");
    await type("Name (optional)", "half");
    await click("Stash 1 file");
    expect(stashSave).toHaveBeenLastCalledWith("/repo", "half", ["a.ts"]);
    await act(async () => container.querySelector<HTMLElement>('[role=checkbox][aria-label="Only chosen"]')!.click());
    await click("Stash 2 files");
    expect(stashSave).toHaveBeenLastCalledWith("/repo", "", []);
  });

  it("takes a stash back, keeps it, or deletes it after a confirmation", async () => {
    vi.spyOn(ipc, "gitStashList").mockResolvedValue([{ id: "s1", message: "half done", branch: "dev", createdAt: 0 }]);
    vi.spyOn(ipc, "gitCommitFiles").mockResolvedValue({ files: [], total: 0 });
    await open("Stash");
    await click("Take back");
    expect(stashApply).toHaveBeenLastCalledWith("/repo", "s1", true);
    await click("half done");
    await click("Apply and keep");
    expect(stashApply).toHaveBeenLastCalledWith("/repo", "s1", false);
    await click("Delete");
    expect(stashDrop).not.toHaveBeenCalled();
    const dialog = document.body.querySelector("[role=dialog],[role=alertdialog]")!;
    await act(async () => [...dialog.querySelectorAll("button")].at(-1)!.click());
    expect(stashDrop).toHaveBeenCalledWith("/repo", "s1");
  });

  it("says when a stash cannot come back", async () => {
    vi.spyOn(ipc, "gitStashList").mockResolvedValue([{ id: "s1", message: "half done", createdAt: 0 }]);
    stashApply.mockRejectedValue("STASH_BLOCKED");
    await open("Stash");
    await click("Take back");
    expect(container.textContent).toContain("nothing was touched");
  });
});
