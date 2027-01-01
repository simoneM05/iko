import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  info: vi.fn(),
  install: vi.fn(),
  openExternal: vi.fn(),
}));

vi.mock("@thock/ipc/platform", () => ({
  isWeb: false,
  IS_LINUX: false,
  openExternal: (url: string) => mocks.openExternal(url),
}));

vi.mock("@thock/ipc/app-update", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc/app-update")>()),
  appUpdate: {
    check: (startup: boolean) => mocks.check(startup),
    info: () => mocks.info(),
    install: (onProgress: unknown) => mocks.install(onProgress),
  },
}));

import "@thock/i18n";
import i18n from "@thock/i18n";
import { resetAppUpdateForTests, useAppUpdateStore } from "@thock/workbench/features/update/app-update";
import { AppUpdateRows } from "@thock/settings/features/settings/AppUpdateRows";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const INFO = { currentVersion: "0.2.0-rc.4", channel: "prerelease" as const, supported: true };
const NEWER = { version: "0.2.0-rc.5", notes: null, notesUrl: "https://github.com/kitsubi-dev/kitsubi/releases/tag/v0.2.0-rc.5" };

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.info.mockResolvedValue(INFO);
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
    root.render(<AppUpdateRows />);
  });
}

function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (!found) throw new Error(`button not rendered: ${name}`);
  return found;
}

describe("AppUpdateRows", () => {
  it("reads version and channel on open, and asks the network only on click", async () => {
    await render();
    expect(mocks.info).toHaveBeenCalledTimes(1);
    expect(mocks.check).not.toHaveBeenCalled();
    expect(container.textContent).toContain(i18n.t("appUpdate.idle"));

    mocks.check.mockResolvedValue({ ...INFO, available: null, skipped: false });
    await act(async () => {
      button(i18n.t("appUpdate.check")).click();
    });
    expect(mocks.check).toHaveBeenCalledWith(false);
    expect(container.textContent).toContain(i18n.t("appUpdate.upToDate", { version: "0.2.0-rc.4" }));
  });

  it("offers update and notes when a newer version exists", async () => {
    await render();
    await act(async () => {
      useAppUpdateStore.setState({ status: { kind: "available", update: NEWER } });
    });
    expect(container.textContent).toContain(i18n.t("appUpdate.available", { version: "0.2.0-rc.5" }));
    mocks.install.mockReturnValue(new Promise(() => {}));
    await act(async () => {
      button(i18n.t("appUpdate.install")).click();
    });
    expect(mocks.install).toHaveBeenCalledTimes(1);
  });

  it("points an install that cannot update itself at the release page", async () => {
    mocks.info.mockResolvedValue({ ...INFO, supported: false });
    await render();
    await act(async () => {
      useAppUpdateStore.setState({ status: { kind: "available", update: NEWER } });
    });
    expect(container.textContent).toContain(i18n.t("appUpdate.unsupported"));
    expect(() => button(i18n.t("appUpdate.install"))).toThrow();
    await act(async () => {
      button(i18n.t("appUpdate.downloadPage")).click();
    });
    expect(mocks.openExternal).toHaveBeenCalledWith(NEWER.notesUrl);
    expect(mocks.install).not.toHaveBeenCalled();
  });

  it("shows a failed check as an alert", async () => {
    mocks.check.mockRejectedValue("APP_UPDATE_CHECK_FAILED: offline");
    await render();
    await act(async () => {
      button(i18n.t("appUpdate.check")).click();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      `${i18n.t("appUpdate.errorCheck")} (offline)`,
    );
  });
});
