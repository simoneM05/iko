import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@thock/ipc/platform", () => ({
  isWeb: false,
  IS_LINUX: true,
  openExternal: vi.fn(),
}));

import "@thock/i18n";
import i18n from "@thock/i18n";
import { resetAppUpdateForTests, useAppUpdateStore } from "@thock/workbench/features/update/app-update";
import { UpdateProgressOverlay } from "./UpdateProgressOverlay";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NEWER = { version: "0.2.0-rc.9", notes: null, notesUrl: "https://github.com/kitsubi-dev/kitsubi/releases/tag/v0.2.0-rc.9" };
const MB = 1024 * 1024;

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  resetAppUpdateForTests();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function setStatus(status: ReturnType<typeof useAppUpdateStore.getState>["status"]) {
  act(() => useAppUpdateStore.setState({ status }));
}

async function render() {
  await act(async () => {
    root.render(<UpdateProgressOverlay />);
  });
}

const overlay = () => container.querySelector('[data-testid="update-overlay"]');
const bar = () => container.querySelector<HTMLElement>('[role="progressbar"]');

describe("UpdateProgressOverlay", () => {
  it("stays out of the way until an update is downloading", async () => {
    await render();
    expect(overlay()).toBeNull();
    setStatus({ kind: "available", update: NEWER });
    expect(overlay()).toBeNull();
  });

  it("shows the real download progress, then the install", async () => {
    await render();
    setStatus({ kind: "downloading", update: NEWER, downloaded: 12 * MB, total: 30 * MB });
    expect(overlay()?.textContent).toContain("Updating to Kitsubi 0.2.0-rc.9");
    expect(bar()?.getAttribute("aria-valuenow")).toBe("40");
    expect(overlay()?.textContent).toContain("12.0 / 30.0 MB");
    expect(overlay()?.textContent).toContain("40%");

    setStatus({ kind: "installing", update: NEWER });
    expect(bar()?.getAttribute("aria-valuenow")).toBe("100");
    expect(overlay()?.textContent).toContain("Kitsubi restarts by itself");
    expect(overlay()?.textContent).toContain("administrator password");
  });

  it("has no number while the size is unknown", async () => {
    await render();
    setStatus({ kind: "downloading", update: NEWER, downloaded: 3 * MB, total: null });
    expect(bar()?.hasAttribute("aria-valuenow")).toBe(false);
    expect(overlay()?.textContent).not.toContain("%");
  });

  it("goes to the background for this update, and comes back for the next download", async () => {
    await render();
    setStatus({ kind: "downloading", update: NEWER, downloaded: 0, total: 30 * MB });
    const hide = [...container.querySelectorAll("button")].find((b) => b.textContent === "Continue in background");
    act(() => hide!.click());
    expect(overlay()).toBeNull();
    setStatus({ kind: "installing", update: NEWER });
    expect(overlay()).toBeNull();

    // The install failed; the retry is a new download and shows again.
    setStatus({ kind: "error", message: "boom", update: NEWER });
    expect(overlay()).toBeNull();
    setStatus({ kind: "downloading", update: NEWER, downloaded: 0, total: 30 * MB });
    expect(overlay()).not.toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(overlay()).toBeNull();
  });
});
