import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import { TreeRow, type VisibleNode } from "@thock/files/features/files/FileTreeRow";
import { useFilesStore } from "@thock/files/features/files/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Workspace-root row of the tree (synthetic depth-0 row). */
const rootNode: VisibleNode = {
  name: "thock",
  isDir: true,
  size: 0,
  mtimeMs: 0,
  path: "/ws/thock",
  depth: 0,
  expanded: true,
  loading: false,
};

const childNode: VisibleNode = {
  ...rootNode,
  name: "src",
  path: "/ws/thock/src",
  depth: 1,
};

describe("TreeRow root-row actions", () => {
  let container: HTMLDivElement;
  let root: Root;
  const refreshTree = vi.fn(async () => {});
  const expandLoadedDirs = vi.fn();
  const collapseAllDirs = vi.fn();
  const onToggleDir = vi.fn();
  const onSelectDir = vi.fn();
  const onMention = vi.fn();

  beforeEach(() => {
    refreshTree.mockClear();
    expandLoadedDirs.mockClear();
    collapseAllDirs.mockClear();
    onToggleDir.mockClear();
    onSelectDir.mockClear();
    onMention.mockClear();
    useFilesStore.setState({ refreshTree, expandLoadedDirs, collapseAllDirs });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render(node: VisibleNode, isRoot: boolean) {
    act(() => {
      root.render(
        <TreeRow
          node={node}
          selected={false}
          isRoot={isRoot}
          onToggleDir={onToggleDir}
          onOpenFile={() => {}}
          onSelectDir={onSelectDir}
          onContextMenu={() => {}}
          onMention={onMention}
          mentionLabel="Add to chat"
        />,
      );
    });
  }

  function refreshButton(): HTMLButtonElement | null {
    return container.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]');
  }

  it("only the workspace-root row carries the refresh, revealed on hover", () => {
    render(childNode, false);
    expect(refreshButton()).toBeNull();
    render(rootNode, true);
    const button = refreshButton();
    expect(button).not.toBeNull();
    // Hover-revealed exactly like the row's mention "+": hidden until the
    // row's group hover (or keyboard focus) shows it.
    expect(button?.className).toContain("hidden");
    expect(button?.className).toContain("group-hover:flex");
    expect(button?.className).toContain("focus-visible:flex");
  });

  it("clicking it reloads the tree without toggling the row", () => {
    render(rootNode, true);
    act(() => {
      refreshButton()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(refreshTree).toHaveBeenCalledTimes(1);
    expect(onToggleDir).not.toHaveBeenCalled();
  });

  it("the root row also carries expand/collapse, revealed on hover; other rows don't", () => {
    render(childNode, false);
    expect(container.querySelector('button[aria-label="Expand loaded folders"]')).toBeNull();
    render(rootNode, true);
    const expand = container.querySelector<HTMLButtonElement>('button[aria-label="Expand loaded folders"]');
    const collapse = container.querySelector<HTMLButtonElement>('button[aria-label="Collapse all folders"]');
    for (const button of [expand, collapse]) {
      expect(button).not.toBeNull();
      // Same slot as refresh: shown only on row hover or keyboard focus, no extra row.
      expect(button!.className).toContain("group-hover:flex");
      expect(button!.className).toContain("focus-visible:flex");
    }
    expect(expand!.title).toMatch(/^Expand loaded folders \((⌥⇧→|Alt\+Shift\+.+)\)$/);
    expect(collapse!.title).toMatch(/^Collapse all folders \((⌥⇧←|Alt\+Shift\+.+)\)$/);
    expect(expand!.getAttribute("aria-keyshortcuts")).toBe("Alt+Shift+ArrowRight");
    expect(collapse!.getAttribute("aria-keyshortcuts")).toBe("Alt+Shift+ArrowLeft");
  });

  it("clicking expand/collapse only runs the bulk action, without toggling the folder", () => {
    render(rootNode, true);
    act(() => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Expand loaded folders"]')!.click();
      container.querySelector<HTMLButtonElement>('button[aria-label="Collapse all folders"]')!.click();
    });
    expect(expandLoadedDirs).toHaveBeenCalledTimes(1);
    expect(collapseAllDirs).toHaveBeenCalledTimes(1);
    expect(onToggleDir).not.toHaveBeenCalled();
  });

  it("a compacted folder row expands the whole path; selection and path actions target the last folder", () => {
    render({
      ...childNode,
      name: "src/features/files",
      path: "/ws/thock/src/features/files",
      compactPaths: [
        "/ws/thock/src",
        "/ws/thock/src/features",
        "/ws/thock/src/features/files",
      ],
    }, false);
    act(() => container.querySelector<HTMLButtonElement>("button")?.click());
    expect(onSelectDir).toHaveBeenCalledWith("/ws/thock/src/features/files");
    expect(onToggleDir).toHaveBeenCalledWith([
      "/ws/thock/src",
      "/ws/thock/src/features",
      "/ws/thock/src/features/files",
    ]);
  });
});

describe("TreeRow git-ignored entries", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function contentButton(node: VisibleNode): HTMLButtonElement | null {
    act(() => {
      root.render(
        <TreeRow
          node={node}
          selected={false}
          isRoot={false}
          onToggleDir={() => {}}
          onOpenFile={() => {}}
          onSelectDir={() => {}}
          onContextMenu={() => {}}
          onMention={() => {}}
          mentionLabel="Add to chat"
        />,
      );
    });
    return container.querySelector<HTMLButtonElement>(`button[title="${node.path}"]`);
  }

  it("draws an ignored entry faded (icon, name and badge together)", () => {
    const ignored = contentButton({ ...childNode, name: ".idea", path: "/ws/thock/.idea", ignored: true });
    expect(ignored?.className).toContain("opacity-50");
  });

  it("keeps regular entries at full strength", () => {
    expect(contentButton(childNode)?.className).not.toContain("opacity-50");
  });
});
