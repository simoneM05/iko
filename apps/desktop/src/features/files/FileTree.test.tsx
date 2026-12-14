import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@thock/i18n";
import { useFilesStore } from "@thock/files/features/files/store";
import { FileTree } from "@thock/files/features/files/FileTree";

vi.mock("@thock/files/features/files/useFileTreeVirtualList", () => ({
  useFileTreeVirtualList: () => ({ parentRef: { current: null }, virtualizer: {}, visible: [] }),
}));
vi.mock("@thock/files/features/files/useFileTreeOperations", () => ({
  useFileTreeOperations: () => ({ openContextMenu: vi.fn() }),
}));
vi.mock("@thock/files/features/files/FileTreeBody", () => ({ FileTreeBody: () => <button>Tree node</button> }));
vi.mock("@thock/files/features/files/FileTreeOverlays", () => ({ FileTreeOverlays: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const expandLoadedDirs = vi.fn();
const collapseAllDirs = vi.fn();

beforeEach(() => {
  expandLoadedDirs.mockClear();
  collapseAllDirs.mockClear();
  useFilesStore.setState({ root: "/repo", expandLoadedDirs, collapseAllDirs });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<FileTree />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it("shortcuts inside the file tree run bulk expand and collapse", () => {
  const tree = container.firstElementChild as HTMLElement;
  act(() => {
    tree.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, shiftKey: true, bubbles: true }));
    tree.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, shiftKey: true, bubbles: true }));
  });
  expect(expandLoadedDirs).toHaveBeenCalledTimes(1);
  expect(collapseAllDirs).toHaveBeenCalledTimes(1);
});

it("the container keeps tabindex=-1 so shortcuts are still caught after a mouse click", () => {
  const tree = container.firstElementChild as HTMLElement;
  // jsdom reports tabIndex -1 for any div; the attribute is what counts.
  expect(tree.getAttribute("tabindex")).toBe("-1");
  act(() => {
    tree.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, shiftKey: true, bubbles: true }));
  });
  expect(expandLoadedDirs).toHaveBeenCalledTimes(1);
  expect(collapseAllDirs).not.toHaveBeenCalled();
});
