import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@thock/i18n";
import { NativeTitleTooltip } from "@thock/ui/components/base/tooltip/native-title-tooltip";
import { BranchMenu, type BranchMenuItem } from "@thock/chat/components/application/ai-chat/branch-menu";

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const BRANCHES: BranchMenuItem[] = [
  { name: "main" },
  { name: "fix/dsh-host-log-hygiene-and-retention" },
  { name: "origin/fix/dsh-host-log-hygiene-and-retention", isRemote: true },
];

/**
 * Found during on-device acceptance: with `title` only on the truncated text
 * span, hovering elsewhere in the row (icon, blank space right of the text)
 * showed no tooltip. Here `NativeTitleTooltip` is mounted alongside the real
 * component to assert that hovering "anywhere in the row" shows the full name.
 * `branch-menu.test.tsx` has no interceptor: its `title` attribute case tests
 * the §2.3 contract, this one covers the end-to-end visible behavior.
 */
describe("full-name tooltip over the whole branch row", () => {
  let container: HTMLDivElement;
  let root: Root | null;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = null;
  });

  afterEach(async () => {
    if (root) {
      const current = root;
      await act(async () => current.unmount());
    }
    container.remove();
    vi.useRealTimers();
  });

  async function openWithInterceptor() {
    const next = createRoot(container);
    root = next;
    await act(async () => {
      next.render(
        <>
          <NativeTitleTooltip />
          <BranchMenu branches={BRANCHES} currentName="main" />
        </>,
      );
    });
    await act(async () => {
      container.querySelector("button")!.click();
    });
    return document.querySelector<HTMLElement>('[role="dialog"]')!;
  }

  const rows = (dialog: HTMLElement) =>
    [...dialog.querySelectorAll<HTMLButtonElement>(".max-h-64 button")];

  const hover = async (element: Element) => {
    await act(async () => {
      element.dispatchEvent(
        new MouseEvent("pointerover", { bubbles: true, relatedTarget: null }),
      );
    });
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
  };

  it("the whole row carries title, moved into data-native-tooltip by the interceptor", async () => {
    const row = rows(await openWithInterceptor())[2];
    expect(row.getAttribute("data-native-tooltip")).toBe(
      "origin/fix/dsh-host-log-hygiene-and-retention",
    );
    expect(row.getAttribute("title")).toBe("");
  });

  it("hovering the row icon (not a text child) also shows the full name", async () => {
    const row = rows(await openWithInterceptor())[2];
    await hover(row.querySelector("svg")!);
    expect(document.querySelector('[role="tooltip"]')?.textContent ?? "").toContain(
      "origin/fix/dsh-host-log-hygiene-and-retention",
    );
  });

  it("hovering the truncated text also shows the full name", async () => {
    const row = rows(await openWithInterceptor())[2];
    await hover(row.querySelector("span.truncate")!);
    expect(document.querySelector('[role="tooltip"]')?.textContent ?? "").toContain(
      "origin/fix/dsh-host-log-hygiene-and-retention",
    );
  });
});