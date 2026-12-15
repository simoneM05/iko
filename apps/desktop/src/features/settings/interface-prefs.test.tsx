import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "@thock/i18n";
import { InterfacePrefsSection } from "@thock/settings/features/settings/InterfacePrefsSection";
import { UI_PREFS_DEFAULTS, readUiPrefs, resetUiPrefsCache } from "@thock/ui/kit/ui-prefs";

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
    localStorage.setItem("thock.ui.prefs", JSON.stringify({ statusBar: "loud", topBarDetails: "yes", composerHints: true }));
    resetUiPrefsCache();
    expect(readUiPrefs()).toEqual({ ...UI_PREFS_DEFAULTS, composerHints: true });
  });

  it("each switch stores its preference and updates the root attribute for keycaps", async () => {
    await act(async () => root.render(<InterfacePrefsSection />));
    const toggle = (label: string) =>
      container.querySelector<HTMLElement>(`[role=switch][aria-label="${i18n.t(label)}"]`)!;

    await act(async () => toggle("settings.uiTopBarDetails").click());
    expect(readUiPrefs().topBarDetails).toBe(true);

    expect(document.documentElement.dataset.kShortcuts).toBe("hover");
    await act(async () => toggle("settings.uiShortcutHints").click());
    expect(readUiPrefs().shortcutHints).toBe("always");
    expect(document.documentElement.dataset.kShortcuts).toBe("always");

    await act(async () => toggle("settings.uiComposerHints").click());
    expect(JSON.parse(localStorage.getItem("thock.ui.prefs")!).composerHints).toBe(true);
  });
});
