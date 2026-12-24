import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@thock/i18n";
import { BranchMenu, type BranchMenuItem } from "@thock/chat/components/application/ai-chat/branch-menu";

// React 18's act() requires this flag to be set by the test environment.
declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const BRANCHES: BranchMenuItem[] = [
  { name: "main" },
  { name: "fix/login-flash" },
  { name: "origin/fix/login-flash", isRemote: true },
  { name: "release/v1.1.6" },
];

describe("BranchMenu branch filtering and full-name hint", () => {
  let container: HTMLDivElement;
  let root: Root | null;

  beforeEach(() => {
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
  });

  async function open(onSelect = vi.fn(), onCreate?: (name: string) => void) {
    const nextRoot = createRoot(container);
    root = nextRoot;
    await act(async () => {
      nextRoot.render(
        <BranchMenu branches={BRANCHES} currentName="main" onSelect={onSelect} onCreate={onCreate} />,
      );
    });
    await act(async () => {
      trigger().click();
    });
    return onSelect;
  }

  function trigger() {
    return container.querySelector<HTMLButtonElement>("button")!;
  }

  /** The popover portals to <body>, so its contents live outside `container`. */
  function dialog() {
    return document.querySelector<HTMLElement>('[role="dialog"]');
  }

  function rows() {
    return [...dialog()!.querySelectorAll<HTMLButtonElement>(".max-h-64 button")];
  }

  function names() {
    return rows().map((row) => row.querySelector("span.truncate")!.textContent);
  }

  /** Controlled input: React tracks the value setter, so set it natively. */
  async function type(value: string) {
    const input = dialog()!.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!
        .set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("lists everything with no input, filters case-insensitively after typing and keeps the remote badge", async () => {
    await open();
    expect(names()).toEqual([
      "main",
      "fix/login-flash",
      "origin/fix/login-flash",
      "release/v1.1.6",
    ]);
    await type("LOGIN");
    expect(names()).toEqual(["fix/login-flash", "origin/fix/login-flash"]);
    expect(rows()[1].textContent).toContain("Remote branch");
  });

  it("clicking a row after filtering still fires onSelect once and closes the popover", async () => {
    const onSelect = await open();
    await type("release");
    await act(async () => {
      rows()[0].click();
    });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("release/v1.1.6");
    expect(dialog()).toBeNull();
  });

  it("shows the empty state with no leftover rows when nothing matches", async () => {
    await open();
    await type("zzz-no-such-branch");
    expect(rows()).toHaveLength(0);
    expect(dialog()!.textContent).toContain("No matching branches");
  });

  it("every whole row carries title = full branch name (not just the truncated text)", async () => {
    await open();
    for (const row of rows()) {
      const name = row.querySelector("span.truncate")!.textContent;
      expect(row.getAttribute("title")).toBe(name);
    }
  });

  it("reopening does not keep the previous filter", async () => {
    await open();
    await type("login");
    expect(names()).toHaveLength(2);
    await act(async () => {
      trigger().click(); // close
    });
    await act(async () => {
      trigger().click(); // reopen
    });
    expect(names()).toEqual([
      "main",
      "fix/login-flash",
      "origin/fix/login-flash",
      "release/v1.1.6",
    ]);
  });

  it("focus lands on the search box after opening; it is the first element of the popover and outside the scroll body", async () => {
    await open();
    const input = dialog()!.querySelector<HTMLInputElement>("input")!;
    expect(document.activeElement).toBe(input);
    // Direct evidence that "the search box sits above the list and does not scroll with it": it is not a descendant of the scroll body.
    expect(input.closest(".max-h-64")).toBeNull();
    // Chosen layout: the first row is the search box (no "Branches" heading row).
    const column = dialog()!.firstElementChild as HTMLElement;
    expect(column.firstElementChild).toBe(input.parentElement);
  });

  it("Esc closes the popover (only once focus is inside it)", async () => {
    await open();
    const input = dialog()!.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(dialog()).toBeNull();
  });

  it("a new branch starts from what was searched in vain, and Enter creates it", async () => {
    const onCreate = vi.fn();
    await open(vi.fn(), onCreate);
    await type("fix/order emails");
    const row = [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === "New branch")!;
    await act(async () => row.click());
    const inputs = dialog()!.querySelectorAll("input");
    const name = inputs[inputs.length - 1];
    expect(name.value).toBe("fix/order emails");
    expect(document.activeElement).toBe(name);
    await act(async () => {
      name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    // Git refuses spaces.
    expect(onCreate).toHaveBeenCalledWith("fix/order-emails");
    expect(dialog()).toBeNull();
  });

  it("without a way to create one the row is not offered", async () => {
    await open();
    expect(dialog()!.textContent).not.toContain("New branch");
  });
});
