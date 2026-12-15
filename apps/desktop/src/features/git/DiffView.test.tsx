import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ipcMock = vi.hoisted(() => ({
  gitDiff: vi.fn(),
  gitDiffImages: vi.fn(),
}));

vi.mock("@thock/ipc", () => ({ ipc: ipcMock }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
// The lightbox pulls in the native browser/webview bridges; not part of this
// view's rendering contract.
vi.mock("@thock/ui/components/base/image-lightbox", () => ({ ImageLightbox: () => null }));

import { DiffView } from "@thock/git/features/git/DiffView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const status = { branch: "main", staged: [], unstaged: [], untracked: [] };

describe("DiffView image files", () => {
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
    vi.resetAllMocks();
  });

  async function render(target: { file: string; staged: boolean }) {
    act(() => {
      root.render(
        <DiffView workspacePath="/ws" target={target} status={status} onBack={() => {}} />,
      );
    });
    await act(async () => {});
  }

  it("renders both revisions for a changed image instead of patch text", async () => {
    ipcMock.gitDiffImages.mockResolvedValue({
      old: "data:image/png;base64,b2xk",
      new: "data:image/png;base64,bmV3",
    });
    await render({ file: "brand/logo.png", staged: false });
    expect(ipcMock.gitDiffImages).toHaveBeenCalledWith("/ws", "brand/logo.png", false);
    expect(ipcMock.gitDiff).not.toHaveBeenCalled();
    const sources = [...container.querySelectorAll("img")].map((img) => img.getAttribute("src"));
    expect(sources).toEqual(["data:image/png;base64,b2xk", "data:image/png;base64,bmV3"]);
    expect(container.textContent).toContain("git.imageBefore");
    expect(container.textContent).toContain("git.imageAfter");
  });

  it("shows one pane for an added image", async () => {
    ipcMock.gitDiffImages.mockResolvedValue({
      old: null,
      new: "data:image/webp;base64,bmV3",
    });
    await render({ file: "brand/hero.webp", staged: true });
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(container.textContent).toContain("git.newFile");
    expect(container.textContent).not.toContain("git.imageBefore");
    expect(ipcMock.gitDiff).not.toHaveBeenCalled();
  });

  it("keeps rendering patch text for non-image files", async () => {
    ipcMock.gitDiff.mockResolvedValue("@@ -1 +1 @@\n-old\n+new");
    await render({ file: "src/app.ts", staged: false });
    expect(ipcMock.gitDiffImages).not.toHaveBeenCalled();
    expect(container.textContent).toContain("+new");
  });

  it("colours added and removed lines by background only, with a gutter mark", async () => {
    ipcMock.gitDiff.mockResolvedValue("@@ -1,2 +1,2 @@\n context\n-old line\n+new line");
    await render({ file: "src/app.ts", staged: false });
    const add = container.querySelector<HTMLElement>('[data-diff-kind="add"]')!;
    const del = container.querySelector<HTMLElement>('[data-diff-kind="del"]')!;
    const hunk = container.querySelector<HTMLElement>('[data-diff-kind="hunk"]')!;
    expect(add.className).toContain("bg-diff-add");
    expect(del.className).toContain("bg-diff-del");
    expect(hunk.className).toContain("bg-accent-soft");
    // Text keeps the normal colour; no green/red text.
    expect(add.innerHTML).not.toMatch(/text-(state-success|text-error|green|red)/);
    expect(add.querySelector(".text-fg-1")).not.toBeNull();
    expect(del.querySelector(".text-fg-1")).not.toBeNull();
    expect(add.querySelector(".bg-diff-add-mark")).not.toBeNull();
    expect(del.querySelector(".bg-diff-del-mark")).not.toBeNull();
  });

  it("marks the changed words of a line-for-line edit in the stronger shade", async () => {
    ipcMock.gitDiff.mockResolvedValue("@@ -1 +1 @@\n-const total = 1;\n+const total = 42;");
    await render({ file: "src/app.ts", staged: false });
    const delWord = container.querySelector<HTMLElement>('[data-diff-kind="del"] [data-diff-word]')!;
    const addWord = container.querySelector<HTMLElement>('[data-diff-kind="add"] [data-diff-word]')!;
    expect(delWord.textContent).toBe("1");
    expect(delWord.className).toContain("bg-diff-del-word");
    expect(addWord.textContent).toBe("42");
    expect(addWord.className).toContain("bg-diff-add-word");
    // The full line text is still there around the marked span.
    expect(container.querySelector('[data-diff-kind="add"]')!.textContent).toContain("+const total = 42;");
  });

  it("does not mark words when removed and added runs do not pair up", async () => {
    ipcMock.gitDiff.mockResolvedValue("@@ -1 +1,2 @@\n-a = 1\n+a = 2\n+b = 3");
    await render({ file: "src/app.ts", staged: false });
    expect(container.querySelector("[data-diff-word]")).toBeNull();
  });
});
