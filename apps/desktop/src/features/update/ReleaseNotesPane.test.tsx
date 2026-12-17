import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@thock/ipc/transport", () => ({ isWeb: false }));
vi.mock("@thock/ipc/platform", () => ({
  getAppVersion: async () => "1.0.5",
  openExternal: vi.fn(),
}));

import i18n from "@thock/i18n";
import { CHANGELOG_DATA } from "@thock/ipc/version/changelog";
import { ReleaseNotesPane } from "@thock/workbench/features/update/ReleaseNotesPane";
import { useReleaseNotesTabStore } from "@thock/workbench/features/update/notes-tab";

// React 18's act() requires this flag to be set by the test environment.
declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** The local changelog's newest entry, shown when the tab is opened manually. */
const newest = CHANGELOG_DATA[0];

/** First bolded title of the newest entry; asserting on this instead of a
 *  hard-coded phrase keeps the test valid across releases. */
const newestMarker = newest.content.en.match(/\*\*(.+?)\*\*/)?.[1] ?? "";

describe("ReleaseNotesPane", () => {
  let container: HTMLDivElement;
  let root: Root | null;

  beforeEach(() => {
    useReleaseNotesTabStore.setState({ open: true, active: true, unreadVersion: undefined });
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

  async function render() {
    const nextRoot = createRoot(container);
    root = nextRoot;
    await act(async () => {
      nextRoot.render(<ReleaseNotesPane />);
    });
  }

  /** The "New version" pill next to the header version number: match the
   *  element exactly instead of searching the body for the phrase, since the
   *  release notes themselves often say "new version". */
  function hasNewVersionPill(): boolean {
    const label = i18n.t("changelog.newVersion");
    return [...container.querySelectorAll("span")].some((el) => el.textContent === label);
  }

  it("shows the local version history when opened manually", async () => {
    await render();

    expect(container.textContent).toContain(`v${newest.version}`);
    expect(container.textContent).toContain(newestMarker);
    // Opened manually (no upgrade announcement): no "New version" marker.
    expect(hasNewVersionPill()).toBe(false);
    // No update entry point of any kind.
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  it("announces the upgraded version from the local history with the New version marker", async () => {
    useReleaseNotesTabStore.setState({ open: true, active: true, unreadVersion: newest.version });
    await render();

    expect(container.textContent).toContain(`v${newest.version}`);
    expect(container.textContent).toContain(newestMarker);
    expect(hasNewVersionPill()).toBe(true);
  });

  it("shows an English-only entry in English when the UI is Italian", async () => {
    const englishOnly = CHANGELOG_DATA.find((entry) => !entry.content.it);
    expect(englishOnly, "new entries are written in English only").toBeDefined();
    const marker = englishOnly!.content.en.match(/\*\*(.+?)\*\*/)?.[1] ?? "";
    const previous = i18n.language;
    await act(async () => {
      await i18n.changeLanguage("it");
    });
    try {
      useReleaseNotesTabStore.setState({ open: true, active: true, unreadVersion: englishOnly!.version });
      await render();
      expect(container.textContent).toContain(marker);
    } finally {
      await act(async () => {
        await i18n.changeLanguage(previous);
      });
    }
  });

  it("says so instead of borrowing another version's notes", async () => {
    const unknown = "9.9.9";
    useReleaseNotesTabStore.setState({ open: true, active: true, unreadVersion: unknown });
    await render();

    expect(container.textContent).toContain(`v${unknown}`);
    expect(container.textContent).toContain("This release ships no release notes.");
    expect(container.textContent).not.toContain(newestMarker);
  });
});
