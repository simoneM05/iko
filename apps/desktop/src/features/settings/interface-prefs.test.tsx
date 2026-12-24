import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "@thock/i18n";
import { InterfacePrefsSection } from "@thock/settings/features/settings/InterfacePrefsSection";
import { UI_PREFS_DEFAULTS, migrateUiPrefs, readUiPrefs, resetUiPrefsCache } from "@thock/ui/kit/ui-prefs";

describe("interface preferences", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    resetUiPrefsCache();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    localStorage.clear();
    resetUiPrefsCache();
  });

  it("defaults to the minimal layout and ignores malformed stored values", () => {
    localStorage.setItem("thock.ui.prefs", JSON.stringify({ iconPack: "loud", composerHints: true }));
    resetUiPrefsCache();
    expect(readUiPrefs()).toEqual({ ...UI_PREFS_DEFAULTS, composerHints: true });
  });

  // #110: the row under the composer lost its "everything" and "hidden"
  // modes; a stored choice is dropped once, the other preferences stay.
  it.each(["essential", "full", "hidden"])("migrates a stored statusBar %s away", (mode) => {
    localStorage.setItem(
      "thock.ui.prefs",
      JSON.stringify({ statusBar: mode, composerHints: true, shortcutHints: "always" }),
    );
    resetUiPrefsCache();
    const prefs = readUiPrefs();
    expect(prefs).toEqual({ ...UI_PREFS_DEFAULTS, composerHints: true, shortcutHints: "always" });
    expect("statusBar" in prefs).toBe(false);
    const stored = JSON.parse(localStorage.getItem("thock.ui.prefs")!);
    expect(stored).toEqual({ composerHints: true, shortcutHints: "always" });
  });

  // One icon set: a stored pack choice is dropped once, the rest stays.
  it("migrates a stored iconPack away", () => {
    localStorage.setItem("thock.ui.prefs", JSON.stringify({ iconPack: "phosphor", composerHints: true }));
    resetUiPrefsCache();
    const prefs = readUiPrefs();
    expect("iconPack" in prefs).toBe(false);
    expect(JSON.parse(localStorage.getItem("thock.ui.prefs")!)).toEqual({ composerHints: true });
  });

  // The sidebar lists by project only: a stored grouping is dropped once.
  it.each(["project", "engine"])("migrates a stored sidebarGroupBy %s away", (group) => {
    localStorage.setItem("thock.ui.prefs", JSON.stringify({ sidebarGroupBy: group, composerHints: true }));
    resetUiPrefsCache();
    const prefs = readUiPrefs();
    expect("sidebarGroupBy" in prefs).toBe(false);
    expect(JSON.parse(localStorage.getItem("thock.ui.prefs")!)).toEqual({ composerHints: true });
  });

  it("migration leaves storage alone when there is nothing to drop", () => {
    expect(migrateUiPrefs(null)).toBeNull();
    expect(migrateUiPrefs("not json")).toBeNull();
    expect(migrateUiPrefs("[1]")).toBeNull();
    expect(migrateUiPrefs(JSON.stringify({ composerHints: true }))).toBeNull();
    expect(migrateUiPrefs(JSON.stringify({ statusBar: "full" }))).toBe("{}");
  });

  it("the interface section no longer offers a row mode", async () => {
    await act(async () => root.render(<InterfacePrefsSection />));
    expect(container.textContent).not.toContain("Row under the composer");
    expect(container.querySelector('[data-setting-anchor="uiStatusBar"]')).toBeNull();
  });

  it("each switch stores its preference and updates the root attribute for keycaps", async () => {
    await act(async () => root.render(<InterfacePrefsSection />));
    const toggle = (label: string) =>
      container.querySelector<HTMLElement>(`[role=switch][aria-label="${i18n.t(label)}"]`)!;

    expect(document.documentElement.dataset.kShortcuts).toBe("hover");
    await act(async () => toggle("settings.uiShortcutHints").click());
    expect(readUiPrefs().shortcutHints).toBe("always");
    expect(document.documentElement.dataset.kShortcuts).toBe("always");

    await act(async () => toggle("settings.uiComposerHints").click());
    expect(JSON.parse(localStorage.getItem("thock.ui.prefs")!).composerHints).toBe(true);
  });
});
