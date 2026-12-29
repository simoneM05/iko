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

  function nav(label: string): HTMLElement | null {
    return container.querySelector(`nav[aria-label="${i18n.t(label as never)}"]`);
  }

  const story = {
    version: "8.8.8",
    date: "2026-01-02",
    content: {
      en: [
        "# Title", "Opening.",
        "## First `story`", "![one](/release-notes/8.8.8/a.webp)", "It **does** v1.2 things. More of it.",
        "## Second story", "Another sentence! And more.",
        "## Fixes", "- **Area:** one.",
      ].join("\n\n"),
    },
  };

  /** jsdom has no layout: a view 500 tall, the parts 400 from each other,
   *  starting at 300. */
  function layout() {
    const at = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const parts = [...container.querySelectorAll("[data-notes-section]")];
      const index = parts.indexOf(this);
      const scrolled = container.querySelector("[data-notes-view]")!.scrollTop;
      return index < 0 ? new DOMRect(0, 0, 800, 500) : new DOMRect(0, 300 + index * 400 - scrolled, 800, 400);
    });
    const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(1500);
    const view = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(500);
    return () => [at, tall, view].forEach((spy) => spy.mockRestore());
  }

  async function scrollTo(top: number) {
    const view = container.querySelector("[data-notes-view]")!;
    await act(async () => {
      view.scrollTop = top;
      view.dispatchEvent(new Event("scroll"));
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
  }

  async function withStory(run: () => Promise<void>) {
    CHANGELOG_DATA.push(story);
    useReleaseNotesTabStore.setState({ open: true, active: true, unreadVersion: story.version });
    const restore = layout();
    try {
      await render();
      await run();
    } finally {
      restore();
      CHANGELOG_DATA.pop();
    }
  }

  it("sums up the stories on top, each a way to its part", () => withStory(async () => {
    const lines = [...nav("changelog.highlights")!.querySelectorAll("button")];
    expect(lines.map((line) => line.querySelector("strong")!.textContent)).toEqual(["First story", "Second story"]);
    expect(lines[0].textContent).toContain("It does v1.2 things.");
    expect(lines[0].textContent).not.toContain("More of it");
    expect(lines[1].textContent).toContain("Another sentence!");
    await act(async () => lines[1].click());
    expect(document.activeElement).toBe(container.querySelectorAll("[data-notes-section]")[1]);
  }));

  it("follows the reading: the part in front, the progress and the parts still to come", () => withStory(async () => {
    const parts = [...container.querySelectorAll<HTMLElement>("[data-notes-section]")];
    const waiting = () => parts.map((part) => part.hasAttribute("data-wait"));
    const inFront = () => nav("changelog.contents")!.querySelector("[aria-current]")!.textContent;
    const progress = () => container.querySelector<HTMLElement>("[data-notes-progress]")!.style.transform;
    expect([...nav("changelog.contents")!.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "First story", "Second story", "Fixes",
    ]);
    // Only what is below the view waits.
    expect(waiting()).toEqual([false, true, true]);
    expect([inFront(), progress()]).toEqual(["First story", "scaleX(0)"]);

    await scrollTo(600);
    expect(waiting()).toEqual([false, false, true]);
    expect([inFront(), progress()]).toEqual(["Second story", "scaleX(0.6)"]);

    await scrollTo(1000);
    expect(waiting()).toEqual([false, false, false]);
    expect([inFront(), progress()]).toEqual(["Fixes", "scaleX(1)"]);

    // Once in, a part stays.
    await scrollTo(0);
    expect(waiting()).toEqual([false, false, false]);
  }));

  it("keeps the chosen part in front until the reader scrolls by hand", () => withStory(async () => {
    const buttons = [...nav("changelog.contents")!.querySelectorAll("button")];
    const inFront = () => nav("changelog.contents")!.querySelector("[aria-current]")!.textContent;
    await act(async () => buttons[1].click());
    await scrollTo(1000);
    expect(inFront()).toBe("Second story");
    container.querySelector("article")!.dispatchEvent(new Event("wheel", { bubbles: true }));
    await scrollTo(1000);
    expect(inFront()).toBe("Fixes");
  }));

  it("goes on following after the language changes", () => withStory(async () => {
    const entry = CHANGELOG_DATA.at(-1)!;
    entry.content.it = `${entry.content.en.replace("## Second story", "## Seconda storia").replace("## Fixes", "## Terza storia\n\nAltro.\n\n## Fixes")}`;
    const before = i18n.language;
    try {
      await act(async () => void (await i18n.changeLanguage("it")));
      await scrollTo(1000);
      expect(nav("changelog.contents")!.querySelector("[aria-current]")!.textContent).toBe("Fixes");
    } finally {
      delete entry.content.it;
      await act(async () => void (await i18n.changeLanguage(before)));
    }
  }));

  it("shows the local version history when opened manually", async () => {
    await render();

    expect(container.textContent).toContain(`v${newest.version}`);
    expect(container.textContent).toContain(newestMarker);
    // Opened manually (no upgrade announcement): no "New version" marker.
    expect(hasNewVersionPill()).toBe(false);
    // No update entry point of any kind: the buttons choose a version or go
    // to a part of these notes.
    expect([...container.querySelectorAll("button")].every((button) => button.closest("nav"))).toBe(true);
    expect(nav("changelog.versions")!.querySelectorAll("button")).toHaveLength(CHANGELOG_DATA.length);
  });

  it("goes through the versions, and marks as new only the announced one", async () => {
    useReleaseNotesTabStore.setState({ open: true, active: true, unreadVersion: newest.version });
    await render();
    const buttons = () => [...nav("changelog.versions")!.querySelectorAll("button")];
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
      expect([...container.querySelectorAll("article li")].filter((li) => !li.closest("nav")), entry.version).toHaveLength(changes);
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
