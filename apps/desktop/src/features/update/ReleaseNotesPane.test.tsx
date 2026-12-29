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

/** Title of an entry (a heading, or the first bold text in older ones);
 *  asserting on this instead of a hard-coded phrase keeps the tests valid
 *  across releases. */
function titleOf(text: string): string {
  const title = text.match(/^# (.+)$/m)?.[1] ?? text.match(/\*\*(.+?)\*\*/)?.[1];
  if (!title) throw new Error("the entry has no title");
  return title;
}
const newestMarker = titleOf(newest.content.en);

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
    // No update entry point of any kind: the only buttons are the versions.
    expect([...container.querySelectorAll("button")].every((button) => button.closest("nav"))).toBe(true);
    expect(container.querySelectorAll("button")).toHaveLength(CHANGELOG_DATA.length);
  });

  it("goes through the versions, and marks as new only the announced one", async () => {
    useReleaseNotesTabStore.setState({ open: true, active: true, unreadVersion: newest.version });
    await render();
    const buttons = () => [...container.querySelectorAll<HTMLButtonElement>("nav button")];
    const current = () => buttons().filter((button) => button.getAttribute("aria-current") === "true");
    expect(current()).toEqual([buttons()[0]]);

    await act(async () => buttons()[3].click());
    expect(current()).toEqual([buttons()[3]]);
    expect(container.querySelector("h1")!.textContent).toBe(titleOf(CHANGELOG_DATA[3].content.en));
    expect(hasNewVersionPill()).toBe(false);

    await act(async () => buttons()[0].click());
    expect(hasNewVersionPill()).toBe(true);
  });

  it("shows every section and every change of an entry, once", async () => {
    for (const entry of CHANGELOG_DATA) {
      useReleaseNotesTabStore.setState({ open: true, active: true, unreadVersion: entry.version });
      await render();
      const written = entry.content.en;
      const changes = (written.match(/^ *- /gm) ?? []).length;
      expect(container.querySelectorAll("article li"), entry.version).toHaveLength(changes);
      const headings = [...written.matchAll(/^## (.+)$/gm)].map((match) => match[1].replaceAll("`", "")).sort();
      if (headings.length) {
        expect([...container.querySelectorAll("h2")].map((el) => el.textContent).sort(), entry.version).toEqual(headings);
      }
      await act(async () => root!.unmount());
      root = null;
    }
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
    const marker = titleOf(englishOnly!.content.en);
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

  it("gives every version one title and real section headings", async () => {
    for (const entry of CHANGELOG_DATA) {
      useReleaseNotesTabStore.setState({ open: true, active: true, unreadVersion: entry.version });
      await render();
      expect([...container.querySelectorAll("h1")].map((el) => el.textContent), entry.version).toEqual([
        titleOf(entry.content.en),
      ]);
      await act(async () => root!.unmount());
      root = null;
    }
  });

  it("draws the pictures shipped with the app and nothing else", async () => {
    const entry = {
      version: "8.8.8",
      date: "2026-01-02",
      content: {
        en: [
          "# Title",
          "![local](/release-notes/8.8.8/hero.webp)",
          "![remote](https://example.com/a.png)",
          "![no scheme](//example.com/a.png)",
          "![climbing](/release-notes/../app-icon.png)",
          "![inline](data:image/png;base64,AAAA)",
          "[a link](https://example.com)",
        ].join("\n\n"),
      },
    };
    CHANGELOG_DATA.push(entry);
    try {
      useReleaseNotesTabStore.setState({ open: true, active: true, unreadVersion: entry.version });
      await render();
      expect([...container.querySelectorAll("img")].map((el) => el.getAttribute("src"))).toEqual([
        "/release-notes/8.8.8/hero.webp",
      ]);
      expect(container.querySelector("a")).toBeNull();
      expect(container.textContent).toContain("a link");
    } finally {
      CHANGELOG_DATA.pop();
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
