import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@thock/ipc/platform", () => ({
  isWeb: false,
  IS_LINUX: true,
  getAppVersion: () => Promise.resolve("0.2.0-rc.8"),
  openExternal: vi.fn(),
}));

import "@thock/i18n";
import i18n from "@thock/i18n";
import { resetAppUpdateForTests, useAppUpdateStore } from "@thock/workbench/features/update/app-update";
import { AppVersionButton } from "./AppVersionButton";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const button = () => container.querySelector<HTMLButtonElement>('[data-testid="sidebar-app-version"]');

describe("AppVersionButton", () => {
  it("shows the running version and opens About", async () => {
    const onOpen = vi.fn();
    await act(async () => {
      root.render(<AppVersionButton onOpen={onOpen} />);
    });
    expect(button()?.textContent).toBe("v0.2.0-rc.8");
    expect(button()?.getAttribute("aria-label")).toBe("Iko 0.2.0-rc.8: open About");
    act(() => button()!.click());
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("says when a newer version was found", async () => {
    await act(async () => {
      root.render(<AppVersionButton onOpen={() => {}} />);
    });
    act(() =>
      useAppUpdateStore.setState({
        status: { kind: "available", update: { version: "0.2.0-rc.9", notes: null, notesUrl: "" } },
      }),
    );
    expect(button()?.getAttribute("aria-label")).toBe("Update available: 0.2.0-rc.9");
    expect(button()?.textContent).toBe("v0.2.0-rc.8");
  });
});
