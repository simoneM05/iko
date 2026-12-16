import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileRow, DirectoryRow } from "@thock/git/features/git/GitTreeRow";
import type { GitFileEntry } from "@thock/ipc";
import type { GitTreeDirNode } from "@thock/git/features/git/git-tree";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));

vi.mock("@thock/ui/components/base/tooltip/tooltip", () => ({
  Tooltip: ({ children }: any) => <>{children}</>,
  TooltipTrigger: ({ children }: any) => <>{children}</>,
  TooltipContent: ({ children }: any) => <div>{children}</div>,
}));


(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("GitTreeRow kit styling", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  function renderFile(entry: GitFileEntry, extra: { isNew?: boolean } = {}) {
    act(() => {
      root.render(
        <FileRow
          entry={entry}
          onOpen={() => {}}
          actionBusy={false}
          isNew={extra.isNew}
        />,
      );
    });
  }

  const letter = () => container.querySelector<HTMLElement>("[data-status-letter]")!;
  const span = (text: string) =>
    Array.from(container.querySelectorAll("span")).find((el) => el.textContent === text);

  it("colours the status badge, not the file name", () => {
    renderFile({ path: "src/main.ts", status: "modified", additions: 12, deletions: 3 });

    expect(letter().textContent).toBe("M");
    expect(letter().className).toContain("bg-waiting-solid");
    expect(letter().className).not.toMatch(/#[0-9a-fA-F]{3,6}/);

    expect(span("main.ts")?.className).toContain("text-fg-1");
    // Folder under the name, quiet, without the separator before the name.
    expect(span("src")?.className).toContain("text-fg-3");
    // The same file-type icon as the file tree.
    expect(container.querySelector("svg")!.textContent).toBe("TS");

    expect(span("+12")?.className).toContain("text-diff-add-mark");
    expect(span("−3")?.className).toContain("text-diff-del-mark");
  });

  it("marks added files green", () => {
    renderFile({ path: "src/App.java", status: "added" });
    expect(letter().textContent).toBe("A");
    expect(letter().className).toContain("text-diff-add-mark");
    expect(span("App.java")?.className).toContain("text-fg-1");
  });

  it("strikes deleted files through in fg-3 with a red letter", () => {
    renderFile({ path: "src/old-module.py", status: "deleted" });
    expect(letter().textContent).toBe("D");
    expect(letter().className).toContain("text-diff-del-mark");
    const name = span("old-module.py");
    expect(name?.className).toContain("line-through");
    expect(name?.className).toContain("text-fg-3");
  });

  it("does not make untracked files look like errors", () => {
    // The backend reports untracked files with status "added"; the "U"
    // comes from the untracked group passing isNew.
    renderFile({ path: "src/new-feature.rs", status: "added" }, { isNew: true });
    expect(letter().textContent).toBe("U");
    expect(letter().className).toContain("text-diff-add-mark");
    expect(letter().className).not.toContain("diff-del");
    const name = span("new-feature.rs");
    expect(name?.className).toContain("text-fg-1");
    expect(name?.className).not.toContain("text-error");
    // Screen readers still hear that the file is new.
    expect(
      container.querySelector('button[aria-label="src/new-feature.rs (git.newFile)"]'),
    ).not.toBeNull();
  });

  it("has a labelled discard action, which takes the place of the counts", () => {
    const onDiscard = vi.fn();
    act(() => {
      root.render(
        <FileRow
          entry={{ path: "a.ts", status: "modified", additions: 4 }}
          discardLabel="Discard"
          onDiscard={onDiscard}
          onOpen={() => {}}
          actionBusy={false}
        />,
      );
    });
    expect(container.querySelector(".k-tnum")!.className).toContain("group-hover:opacity-0");
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Discard"]')!.click());
    expect(onDiscard).toHaveBeenCalledWith("a.ts");
  });

  it("renders directory row with a quiet folder icon, count and toggle", () => {
    const dirNode: GitTreeDirNode = {
      id: "src/features",
      name: "features",
      path: "src/features",
      type: "dir",
      depth: 1,
      children: [],
      allPaths: ["src/features/a.ts", "src/features/b.ts"],
    };
    const onToggleOpen = vi.fn();
    const onDiscard = vi.fn();

    act(() => {
      root.render(
        <DirectoryRow
          node={dirNode}
          isOpen={false}
          onToggleOpen={onToggleOpen}
          selectedState="none"
          onToggleSelect={() => {}}
          discardLabel="Discard"
          onDiscard={onDiscard}
          actionBusy={false}
        />,
      );
    });

    expect(container.textContent).toContain("features");
    expect(container.textContent).toContain("features2");
    expect(container.querySelector("[data-folder-icon]")!.className).toContain("text-fg-3");

    const toggle = container.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    act(() => toggle.click());
    expect(onToggleOpen).toHaveBeenCalledWith("src/features");
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Discard"]')!.click());
    expect(onDiscard).toHaveBeenCalledWith(["src/features/a.ts", "src/features/b.ts"]);
  });
});
