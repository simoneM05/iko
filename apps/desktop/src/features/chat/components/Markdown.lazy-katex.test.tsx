import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Markdown from "@thock/chat/features/chat/components/Markdown";
import { loadKatex } from "@thock/chat/features/chat/components/lazy-katex";

vi.mock("@thock/ipc", () => ({
  ipc: { listDir: vi.fn(), listFileIndex: vi.fn(), readFile: vi.fn() },
}));

// React's act() environment flag — a well-known global the runtime can't
// validate, so a named cast with no narrowing is the right boundary.
const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;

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

// This file runs in its own module graph, so KaTeX starts out unloaded here
// (Markdown.test.tsx preloads it, as the app does after startup).
describe("KaTeX loaded on demand", () => {
  it("typesets a formula rendered before the KaTeX chunk arrived", async () => {
    await act(async () => {
      root.render(<Markdown text={"Energy $E = mc^2$ here"} workspacePath="/ws" />);
    });
    // The render asked for KaTeX; once the chunk lands the same Markdown
    // re-renders with the typesetter, without any new text.
    await act(async () => {
      await loadKatex();
    });
    expect(container.querySelector(".katex")).not.toBeNull();
    expect(container.textContent).not.toContain("$E = mc^2$");
  });

  it("leaves text without math alone", async () => {
    await act(async () => {
      root.render(<Markdown text={"Costs 5 euro, no math"} workspacePath="/ws" />);
    });
    expect(container.querySelector(".katex")).toBeNull();
    expect(container.textContent).toBe("Costs 5 euro, no math");
  });
});
