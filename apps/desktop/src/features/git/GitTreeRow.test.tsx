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
  TooltipContent: ({ children }: any) => <div>{children}</div>,
}));

vi.mock("react-aria-components", () => ({
  Focusable: ({ children }: any) => <>{children}</>,
  Checkbox: ({ isSelected, onChange, ...props }: any) => (
    <input
      type="checkbox"
      checked={!!isSelected}
      onChange={(e) => onChange?.(e.target.checked)}
      aria-label={props["aria-label"]}
    />
  ),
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

  function renderFile(entry: GitFileEntry, extra: { isNew?: boolean; actionKind?: "stage" | "unstage" } = {}) {
    act(() => {
      root.render(
        <FileRow
          entry={entry}
          actionLabel={extra.actionKind === "unstage" ? "Unstage" : "Stage"}
          actionKind={extra.actionKind ?? "stage"}
          onAction={() => {}}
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

  it("colours only the status letter; the file name stays fg-1", () => {
    renderFile({ path: "src/main.ts", status: "modified", additions: 12, deletions: 3 });

    expect(letter().textContent).toBe("M");
    expect(letter().className).toContain("text-warning");
    expect(letter().className).not.toMatch(/#[0-9a-fA-F]{3,6}/);

    expect(span("main.ts")?.className).toContain("text-fg-1");
    // Folder follows the name, quiet, without the separator before the name.
    expect(span("src")?.className).toContain("text-fg-3");
    // No file-type icon in this pane.
    expect(container.innerHTML).not.toContain("TS");

    expect(span("+12")?.className).toContain("text-diff-add-mark");
    expect(span("−3")?.className).toContain("text-diff-del-mark");
  });

  it("marks added files green", () => {
    renderFile({ path: "src/App.java", status: "added" }, { actionKind: "unstage" });
    expect(letter().textContent).toBe("A");
    expect(letter().className).toContain("text-done");
    expect(span("App.java")?.className).toContain("text-fg-1");
  });

  it("strikes deleted files through in fg-3 with a red letter", () => {
    renderFile({ path: "src/old-module.py", status: "deleted" });
    expect(letter().textContent).toBe("D");
    expect(letter().className).toContain("text-error");
    const name = span("old-module.py");
    expect(name?.className).toContain("line-through");
    expect(name?.className).toContain("text-fg-3");
  });

  it("does not make untracked files look like errors", () => {
    // The backend reports untracked files with status "added"; the "U"
    // comes from the untracked group passing isNew.
    renderFile({ path: "src/new-feature.rs", status: "added" }, { isNew: true });
    expect(letter().textContent).toBe("U");
    expect(letter().className).toContain("text-done");
    expect(letter().className).not.toContain("text-error");
    const name = span("new-feature.rs");
    expect(name?.className).toContain("text-fg-1");
    expect(name?.className).not.toContain("text-error");
    // Screen readers still hear that the file is new.
    expect(
      container.querySelector('button[aria-label="src/new-feature.rs (git.newFile)"]'),
    ).not.toBeNull();
  });

  it("renders a 28px row with labelled stage and discard actions", () => {
    const onAction = vi.fn();
    const onDiscard = vi.fn();
    act(() => {
      root.render(
        <FileRow
          entry={{ path: "a.ts", status: "modified" }}
          actionLabel="Stage"
          actionKind="stage"
          discardLabel="Discard"
          onDiscard={onDiscard}
          onAction={onAction}
          onOpen={() => {}}
          actionBusy={false}
        />,
      );
    });
    expect(container.querySelector("li")!.className).toContain("h-7");
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Stage"]')!.click());
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Discard"]')!.click());
    expect(onAction).toHaveBeenCalledWith("a.ts");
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
    const onAction = vi.fn();

    act(() => {
      root.render(
        <DirectoryRow
          node={dirNode}
          isOpen={false}
          onToggleOpen={onToggleOpen}
          selectedState="none"
          onToggleSelect={() => {}}
          actionLabel="Stage"
          actionKind="stage"
          onAction={onAction}
          actionBusy={false}
        />,
      );
    });

    expect(container.textContent).toContain("features");
    expect(container.textContent).toContain("(2)");
    expect(container.querySelector("[data-folder-icon]")!.className).toContain("text-fg-3");

    const toggle = container.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    act(() => toggle.click());
    expect(onToggleOpen).toHaveBeenCalledWith("src/features");
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Stage"]')!.click());
    expect(onAction).toHaveBeenCalledWith(["src/features/a.ts", "src/features/b.ts"]);
  });
});
