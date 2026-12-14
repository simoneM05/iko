import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
// Side-effect import: initializes the i18next instance useTranslation reads.
import i18n from "@thock/i18n";

// Minimal stubs: the status bar polls ipc.appMetrics / rescanSessions and
// subscribes via listenScanProgress; none of that is under test here.
vi.mock("@thock/ipc", () => ({
  ipc: {
    appMetrics: vi.fn(() => Promise.withResolvers<unknown>().promise),
    rescanSessions: vi.fn(() => Promise.resolve()),
  },
}));

vi.mock("@thock/ipc/events", () => ({
  listenScanProgress: vi.fn(() => Promise.resolve(() => {})),
}));

// Web fallback paths would open a real WebSocket bridge in jsdom; stub them.
vi.mock("@thock/ipc/platform", () => ({
  isWeb: true,
  getAppVersion: vi.fn(() => Promise.resolve(null)),
  setWebviewZoom: vi.fn(),
  pickFile: vi.fn(async () => null),
}));

import { AppStatusBar } from "./app-status-bar";
import { getAppVersion } from "@thock/ipc/platform";
import { useReleaseNotesTabStore } from "@thock/workbench/features/update/notes-tab";

// React 18's act() requires this flag to be set by the test environment.
declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("AppStatusBar version chip", () => {
  afterEach(() => {
    // The shared platform mock defaults to no version; restore it.
    vi.mocked(getAppVersion).mockResolvedValue(null);
    useReleaseNotesTabStore.setState({ open: false, active: false });
  });

  it("opens the release-notes center tab when the version chip is clicked", async () => {
    vi.mocked(getAppVersion).mockResolvedValue("1.0.2");
    useReleaseNotesTabStore.setState({ open: false, active: false });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<AppStatusBar />);
      });
      const chip = [...container.querySelectorAll("button")].find(
        (b) => b.textContent === "v1.0.2",
      );
      expect(chip).toBeDefined();
      await act(async () => {
        chip!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      // The version is no longer a popup: it opens (and focuses) the release notes tab.
      expect(useReleaseNotesTabStore.getState()).toMatchObject({ open: true, active: true });
      expect(chip!.getAttribute("aria-label")).toBe(i18n.t("changelog.title"));
      expect(chip!.getAttribute("title")).toBe(i18n.t("commands.openReleaseNotes"));
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
