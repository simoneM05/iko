import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getAppSettings = vi.fn();
const updateAppSettings = vi.fn();
vi.mock("@thock/ipc", () => ({
  ipc: {
    getAppSettings: () => getAppSettings(),
    updateAppSettings: (settings: unknown) => updateAppSettings(settings),
  },
}));

import "@thock/i18n";
import i18n from "@thock/i18n";
import {
  resetGithubAvatarPreferenceForTests,
  useGithubAvatarPreferenceStore,
} from "@thock/chat/features/chat/github-avatar-preference";
import { GithubAvatarsRow } from "@thock/settings/features/settings/GithubAvatarsRow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  getAppSettings.mockReset();
  updateAppSettings.mockReset();
  resetGithubAvatarPreferenceForTests();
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
    root.render(<GithubAvatarsRow />);
  });
}

function toggle(): HTMLInputElement {
  const label = i18n.t("settings.githubAvatars");
  const element = container.querySelector<HTMLInputElement>(
    `[role="switch"][aria-label="${label}"]`,
  );
  if (!element) throw new Error("switch not rendered");
  return element;
}

async function click(element: HTMLElement) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

describe("GithubAvatarsRow (#69)", () => {
  it("starts on when settings have no value", async () => {
    getAppSettings.mockResolvedValue({});
    await render();
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(container.querySelector("[data-setting-anchor='githubAvatars']")).not.toBeNull();
  });

  it("reflects a persisted switch-off", async () => {
    getAppSettings.mockResolvedValue({ githubAvatars: false });
    await render();
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });

  it("turning it on saves onto the latest settings", async () => {
    getAppSettings.mockResolvedValue({ theme: "dark", githubAvatars: false });
    updateAppSettings.mockResolvedValue(undefined);
    await render();
    await click(toggle());
    await vi.waitFor(() => expect(useGithubAvatarPreferenceStore.getState().enabled).toBe(true));
    expect(updateAppSettings).toHaveBeenLastCalledWith({ theme: "dark", githubAvatars: true });
    expect(container.querySelector("[role='alert']")).toBeNull();
  });

  it("a failed save keeps it off and says so", async () => {
    getAppSettings.mockResolvedValue({ githubAvatars: false });
    updateAppSettings.mockRejectedValue(new Error("disk full"));
    await render();
    await click(toggle());
    await vi.waitFor(() =>
      expect(container.querySelector("[role='alert']")?.textContent).toContain("disk full"),
    );
    expect(useGithubAvatarPreferenceStore.getState().enabled).toBe(false);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });
});
