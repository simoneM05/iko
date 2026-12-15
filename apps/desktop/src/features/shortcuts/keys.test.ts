import { afterEach, describe, expect, it, vi } from "vitest";
import { ipc, type AppSettings } from "@thock/ipc";
import { shortcutActions } from "@thock/workbench/features/shortcuts/actions";
import { shortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { useShortcutsStore } from "@thock/workbench/features/shortcuts/store";

describe("shortcutKeys (keycap hints from the live bindings)", () => {
  it("draws the default binding as space-separated keys", () => {
    expect(shortcutKeys("toggleChanges", {})).toBe("Ctrl Shift G");
    expect(shortcutKeys("toggleTerminal", {})).toBe("Ctrl J");
  });

  it("follows a rebinding and hides an unbound or unknown action", () => {
    expect(shortcutKeys("toggleChanges", { toggleChangesShortcut: "alt+g" })).toBe("Alt G");
    expect(shortcutKeys("toggleChanges", { toggleChangesShortcut: "" })).toBeNull();
    expect(shortcutKeys("noSuchAction", {})).toBeNull();
  });
});

describe("shortcut store reload", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reads the setting of every action in the table (closeTab was once skipped)", async () => {
    const settings: Record<string, string> = {};
    for (const action of shortcutActions) settings[action.setting] = `alt+${action.id}`;
    vi.spyOn(ipc, "getAppSettings").mockResolvedValue(settings as unknown as AppSettings);
    await useShortcutsStore.getState().reload();
    const values = useShortcutsStore.getState().values;
    for (const action of shortcutActions) expect(values[action.setting]).toBe(`alt+${action.id}`);
  });
});
