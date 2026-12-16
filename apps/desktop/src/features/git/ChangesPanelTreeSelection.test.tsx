import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChangesPanel } from "@thock/git/features/git/ChangesPanel";
import { useGitStore } from "@thock/git/features/git/store";

vi.mock("@thock/files/features/files/FilesPanel", () => ({ FilesPanel: () => <div>files</div> }));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string, opts?: any) => key.replace("{{count}}", opts?.count ?? "") }),
}));



vi.mock("@thock/ui/components/dialogs", () => ({
  ConfirmDialog: ({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) => (
    <>
      <button onClick={onConfirm}>confirm</button>
      <button onClick={onCancel}>cancel</button>
    </>
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("ChangesPanel tree view and checkbox selection", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    useGitStore.setState({
      statusByWorkspace: {
        "/repo": {
          branch: "main",
          ahead: 0,
          behind: 0,
          staged: [{ path: "staged-root.ts", status: "M" }],
          unstaged: [
            { path: "src/features/git/ChangesPanel.tsx", status: "M", additions: 10, deletions: 2 },
            { path: "src/features/git/store.ts", status: "M", additions: 5, deletions: 0 },
            { path: "docs/readme.md", status: "M", additions: 1, deletions: 1 },
          ],
          untracked: [{ path: "new-file.ts", status: "added" }],
        },
      },
      refresh: vi.fn().mockResolvedValue(undefined),
      loadBranches: vi.fn().mockResolvedValue(undefined),
      stage: vi.fn().mockResolvedValue(undefined),
      unstage: vi.fn().mockResolvedValue(undefined),
      discard: vi.fn().mockResolvedValue(undefined),
      commit: vi.fn().mockResolvedValue("commit-hash-123"),
      openDiff: vi.fn(),
    });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it("renders tree view with directory nodes by default", () => {
    act(() => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));

    // The unstaged section should contain compacted directory "src/features/git" and "docs"
    expect(container.textContent).toContain("src/features/git");
    expect(container.textContent).toContain("docs");
    expect(container.textContent).toContain("ChangesPanel.tsx");
    expect(container.textContent).toContain("store.ts");
    expect(container.textContent).toContain("readme.md");
  });

  it("toggles directory collapse and expand in tree view", () => {
    act(() => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));

    expect(container.textContent).toContain("ChangesPanel.tsx");

    // Click collapse on "src/features/git" directory
    const dirBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("src/features/git"),
    );
    expect(dirBtn).toBeDefined();

    act(() => {
      dirBtn!.click();
    });

    // Its child files should now be collapsed (unmounted)
    expect(container.textContent).not.toContain("ChangesPanel.tsx");
    expect(container.textContent).not.toContain("store.ts");

    // Click again to expand
    act(() => {
      dirBtn!.click();
    });

    expect(container.textContent).toContain("ChangesPanel.tsx");
    expect(container.textContent).toContain("store.ts");
  });

  it("toggles between flat view and tree view from the header's more menu", () => {
    act(() => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));

    const folderToggles = () =>
      container.querySelectorAll('button[aria-label^="git.collapseFolder"], button[aria-label^="git.expandFolder"]');
    const pickFromMoreMenu = (label: string) => {
      act(() => container.querySelector<HTMLButtonElement>('button[aria-label="git.moreActions"]')!.click());
      const item = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
        (el) => el.textContent === label,
      );
      expect(item).toBeDefined();
      act(() => item!.click());
    };

    // Initially in tree view: directory rows exist.
    expect(container.textContent).toContain("src/features/git");
    expect(folderToggles().length).toBeGreaterThan(0);

    pickFromMoreMenu("git.viewAsList");

    // Flat view: no directory rows; each file row names the file, then its folder.
    expect(folderToggles()).toHaveLength(0);
    const row = Array.from(container.querySelectorAll("li")).find((li) => li.textContent?.includes("ChangesPanel.tsx"))!;
    expect(row.textContent).toContain("src/features/git");
    expect(document.body.querySelector('[role="menu"]')).toBeNull();

    pickFromMoreMenu("git.viewAsTree");
    expect(folderToggles().length).toBeGreaterThan(0);
  });

  it("commits with Ctrl+Enter with the branch named beside the button", async () => {
    act(() => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));
    const textarea = container.querySelector<HTMLTextAreaElement>("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(textarea, "fix: thing");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const commitBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "git.commitFiles")!;
    expect(commitBtn).toBeDefined();
    expect(commitBtn.getAttribute("data-variant")).toBe("primary");
    expect(commitBtn.title).toMatch(/Enter/);
    expect(commitBtn.parentElement!.textContent).toContain("main");

    // Plain Enter types a newline, it does not commit.
    await act(async () => {
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(useGitStore.getState().commit).not.toHaveBeenCalled();

    await act(async () => {
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    });
    expect(useGitStore.getState().commit).toHaveBeenCalledWith("/repo", "fix: thing");
  });

  it("toggles file checkbox and directory checkbox", () => {
    act(() => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));

    // Staged file is selected by default
    const stagedCheckbox = container.querySelector<HTMLElement>('[role=checkbox][aria-label="staged-root.ts"]')!;
    expect(stagedCheckbox).not.toBeNull();
    expect(stagedCheckbox.getAttribute("aria-checked")).toBe("true");

    // Unstaged file is initially unchecked
    const fileCheckbox = container.querySelector<HTMLElement>(
      '[role=checkbox][aria-label="src/features/git/ChangesPanel.tsx"]',
    )!;
    expect(fileCheckbox).not.toBeNull();
    expect(fileCheckbox.getAttribute("aria-checked")).toBe("false");

    // Toggle file checkbox
    act(() => {
      fileCheckbox.click();
    });
    expect(fileCheckbox.getAttribute("aria-checked")).toBe("true");

    // Directory checkbox: "src/features/git" has 2 files, 1 checked -> should be indeterminate
    const dirCheckbox = container.querySelector<HTMLElement>(
      '[role=checkbox][aria-label="src/features/git"]',
    )!;
    expect(dirCheckbox).not.toBeNull();
    expect(dirCheckbox.getAttribute("aria-checked")).toBe("mixed");

    // Click dir checkbox to select all files in directory
    act(() => {
      dirCheckbox.click();
    });

    const storeCheckbox = container.querySelector<HTMLElement>(
      '[role=checkbox][aria-label="src/features/git/store.ts"]',
    )!;
    expect(storeCheckbox.getAttribute("aria-checked")).toBe("true");
    expect(dirCheckbox.getAttribute("aria-checked")).toBe("true");
  });

  it("the top checkbox takes every file, then none", () => {
    act(() => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));
    const all = container.querySelector<HTMLElement>('[role=checkbox][aria-label="git.selectAll"]')!;
    const states = () => [...container.querySelectorAll("li [role=checkbox]")].map((c) => c.getAttribute("aria-checked"));
    expect(all.getAttribute("aria-checked")).toBe("mixed");
    act(() => all.click());
    expect(new Set(states())).toEqual(new Set(["true"]));
    act(() => all.click());
    expect(new Set(states())).toEqual(new Set(["false"]));
  });

  it("without changes only the branch is left, unless a message was being written", () => {
    act(() => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));
    const clean = () => act(() => useGitStore.setState({ statusByWorkspace: { "/repo": { branch: "main", staged: [], unstaged: [], untracked: [] } } }));
    const dirty = useGitStore.getState().statusByWorkspace["/repo"];
    clean();
    expect(container.querySelector("textarea")).toBeNull();
    expect(container.querySelector('[aria-label="git.branch"]')!.textContent).toContain("main");
    act(() => useGitStore.setState({ statusByWorkspace: { "/repo": dirty } }));
    typeCommitMessage("half a message");
    clean();
    expect(container.querySelector("textarea")!.value).toBe("half a message");
  });

  it("submits selected files: auto-stages selected unstaged files before commit", async () => {
    act(() => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));

    // Select an unstaged file
    const fileCheckbox = container.querySelector<HTMLElement>(
      '[role=checkbox][aria-label="src/features/git/ChangesPanel.tsx"]',
    )!;
    act(() => {
      fileCheckbox.click();
    });

    // Enter commit message
    const textarea = container.querySelector<HTMLTextAreaElement>("textarea")!;
    act(() => {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      nativeSetter?.call(textarea, "feat: new tree view");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

    // Commit button should show count of selected items (1 staged + 1 selected unstaged = 2)
    const commitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("git.commit"),
    )!;
    expect(commitBtn).toBeDefined();
    expect(commitBtn.disabled).toBe(false);

    await act(async () => {
      commitBtn.click();
    });

    // It should have auto-staged the selected unstaged file
    expect(useGitStore.getState().stage).toHaveBeenCalledWith("/repo", ["src/features/git/ChangesPanel.tsx"]);
    // And called commit with message
    expect(useGitStore.getState().commit).toHaveBeenCalledWith("/repo", "feat: new tree view");
  });

  function typeCommitMessage(text: string) {
    const textarea = container.querySelector<HTMLTextAreaElement>("textarea")!;
    act(() => {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      nativeSetter?.call(textarea, text);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function clickCommitButton() {
    const commitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("git.commit"),
    )!;
    expect(commitBtn.disabled).toBe(false);
    act(() => {
      commitBtn.click();
    });
  }

  function commitDialogButtons() {
    return Array.from(container.querySelectorAll("button")).filter(
      (b) => b.textContent === "confirm" || b.textContent === "cancel",
    );
  }

  it("asks for confirmation before unstaging staged-but-unselected files", async () => {
    act(() => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));

    // Uncheck the default-selected staged file, select an unstaged one instead
    const stagedCheckbox = container.querySelector<HTMLElement>('[role=checkbox][aria-label="staged-root.ts"]')!;
    act(() => {
      stagedCheckbox.click();
    });
    const fileCheckbox = container.querySelector<HTMLElement>(
      '[role=checkbox][aria-label="src/features/git/ChangesPanel.tsx"]',
    )!;
    act(() => {
      fileCheckbox.click();
    });
    typeCommitMessage("feat: only the checked file");

    clickCommitButton();

    // Nothing mutating may run before the user confirms
    expect(useGitStore.getState().commit).not.toHaveBeenCalled();
    expect(useGitStore.getState().unstage).not.toHaveBeenCalled();
    expect(useGitStore.getState().stage).not.toHaveBeenCalled();
    expect(commitDialogButtons().length).toBeGreaterThan(0);

    const confirmBtn = commitDialogButtons().find((b) => b.textContent === "confirm")!;
    await act(async () => {
      confirmBtn.click();
    });

    expect(useGitStore.getState().unstage).toHaveBeenCalledWith("/repo", ["staged-root.ts"]);
    expect(useGitStore.getState().stage).toHaveBeenCalledWith("/repo", [
      "src/features/git/ChangesPanel.tsx",
    ]);
    expect(useGitStore.getState().commit).toHaveBeenCalledWith("/repo", "feat: only the checked file");
  });

  it("canceling the dialog leaves the index and worktree untouched", () => {
    act(() => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));

    const stagedCheckbox = container.querySelector<HTMLElement>('[role=checkbox][aria-label="staged-root.ts"]')!;
    act(() => {
      stagedCheckbox.click();
    });
    const fileCheckbox = container.querySelector<HTMLElement>(
      '[role=checkbox][aria-label="src/features/git/ChangesPanel.tsx"]',
    )!;
    act(() => {
      fileCheckbox.click();
    });
    typeCommitMessage("feat: unchecked staged file");

    clickCommitButton();
    expect(commitDialogButtons().length).toBeGreaterThan(0);

    const cancelBtn = commitDialogButtons().find((b) => b.textContent === "cancel")!;
    act(() => {
      cancelBtn.click();
    });

    expect(useGitStore.getState().commit).not.toHaveBeenCalled();
    expect(useGitStore.getState().unstage).not.toHaveBeenCalled();
    expect(useGitStore.getState().stage).not.toHaveBeenCalled();
    // Dialog closed
    expect(commitDialogButtons().length).toBe(0);
  });

  it("stages a partially staged file in full so it commits whole", async () => {
    // Same path in both groups: indexed half + further worktree edits.
    useGitStore.setState({
      statusByWorkspace: {
        "/repo": {
          branch: "main",
          ahead: 0,
          behind: 0,
          staged: [{ path: "partial.ts", status: "M" }],
          unstaged: [{ path: "partial.ts", status: "M", additions: 3, deletions: 1 }],
          untracked: [],
        },
      },
    });

    act(() => root.render(<ChangesPanel workspacePath="/repo" repoPath="/repo" />));

    // Staged file is selected by default; committing must not silently
    // include only its indexed half.
    typeCommitMessage("feat: whole file");
    clickCommitButton();

    await act(async () => {});

    expect(useGitStore.getState().stage).toHaveBeenCalledWith("/repo", ["partial.ts"]);
    expect(useGitStore.getState().unstage).not.toHaveBeenCalled();
    expect(useGitStore.getState().commit).toHaveBeenCalledWith("/repo", "feat: whole file");
  });
});
