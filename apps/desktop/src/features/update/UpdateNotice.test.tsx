import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  install: vi.fn(),
  openExternal: vi.fn(),
}));

vi.mock("@thock/ipc/platform", () => ({
  isWeb: false,
  IS_LINUX: true,
  openExternal: (url: string) => mocks.openExternal(url),
}));

vi.mock("@thock/ipc/app-update", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc/app-update")>()),
  appUpdate: {
    check: vi.fn(),
    info: vi.fn(),
    install: (onProgress: unknown) => mocks.install(onProgress),
  },
}));

import "@thock/i18n";
import i18n from "@thock/i18n";
import { resetAppUpdateForTests, useAppUpdateStore } from "@thock/workbench/features/update/app-update";
import { UpdateNotice } from "./UpdateNotice";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NEWER = { version: "0.2.0-rc.5", notes: null, notesUrl: "https://github.com/kitsubi-dev/kitsubi/releases/tag/v0.2.0-rc.5" };

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  mocks.install.mockReset();
  mocks.openExternal.mockReset();
  resetAppUpdateForTests();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render() {
  await act(async () => {
    root.render(<UpdateNotice />);
  });
}

function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.textContent === name || candidate.getAttribute("aria-label") === name,
  );
  if (!found) throw new Error(`button not rendered: ${name}`);
  return found;
}

async function click(element: HTMLElement) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

describe("UpdateNotice", () => {
  it("renders nothing until the startup check opens it", async () => {
    useAppUpdateStore.setState({ status: { kind: "available", update: NEWER } });
    await render();
    expect(container.textContent).toBe("");
  });

  it("names the version and downloads only on click", async () => {
    useAppUpdateStore.setState({ status: { kind: "available", update: NEWER }, noticeOpen: true });
    await render();
    expect(container.textContent).toContain(i18n.t("appUpdate.notice", { version: "0.2.0-rc.5" }));
    expect(mocks.install).not.toHaveBeenCalled();

    await click(button(i18n.t("appUpdate.notes")));
    expect(mocks.openExternal).toHaveBeenCalledWith(NEWER.notesUrl);
    expect(mocks.install).not.toHaveBeenCalled();

    mocks.install.mockReturnValue(new Promise(() => {}));
    await click(button(i18n.t("appUpdate.install")));
    expect(mocks.install).toHaveBeenCalledTimes(1);
    expect(useAppUpdateStore.getState().status.kind).toBe("downloading");
    expect(container.textContent).toContain(i18n.t("appUpdate.downloadingUnknown", { version: "0.2.0-rc.5" }));
  });

  it("shows the progress and hides the buttons while working", async () => {
    useAppUpdateStore.setState({
      status: { kind: "downloading", update: NEWER, downloaded: 30, total: 120 },
      noticeOpen: true,
    });
    await render();
    expect(container.textContent).toContain(
      i18n.t("appUpdate.downloading", { version: "0.2.0-rc.5", percent: 25 }),
    );
    expect(container.querySelectorAll("button")).toHaveLength(0);

    await act(async () => {
      useAppUpdateStore.setState({ status: { kind: "installing", update: NEWER } });
    });
    expect(container.textContent).toContain(i18n.t("appUpdate.installingLinuxHint"));
  });

  it("keeps a failed install in the card with the same button to retry", async () => {
    useAppUpdateStore.setState({
      status: { kind: "error", message: "The update could not be installed", update: NEWER },
      noticeOpen: true,
    });
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("The update could not be installed");
    expect(button(i18n.t("appUpdate.install"))).toBeTruthy();
  });

  it("closes for this run", async () => {
    useAppUpdateStore.setState({ status: { kind: "available", update: NEWER }, noticeOpen: true });
    await render();
    await click(button(i18n.t("appUpdate.noticeDismiss")));
    expect(useAppUpdateStore.getState().noticeOpen).toBe(false);
    expect(container.textContent).toBe("");
    expect(mocks.install).not.toHaveBeenCalled();
  });
});
