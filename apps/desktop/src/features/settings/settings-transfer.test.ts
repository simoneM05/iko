import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings } from "@thock/ipc";
import { readUiPrefs, resetUiPrefsCache, setUiPref, UI_PREFS_DEFAULTS } from "@thock/ui/kit/ui-prefs";

const mocks = vi.hoisted(() => ({
  getAppSettings: vi.fn(),
  updateAppSettings: vi.fn(async () => null),
  readFile: vi.fn(),
  pickFile: vi.fn(),
}));
vi.mock("@thock/ipc", () => ({
  ipc: new Proxy(
    { getAppSettings: mocks.getAppSettings, updateAppSettings: mocks.updateAppSettings, readFile: mocks.readFile },
    { get: (target, prop) => (prop in target ? Reflect.get(target, prop) : async () => null) },
  ),
}));
vi.mock("@thock/ipc/platform", async (original) => ({
  ...(await original<typeof import("@thock/ipc/platform")>()),
  isWeb: false,
  pickFile: mocks.pickFile,
  setWebviewZoom: vi.fn(),
}));

import { importSettings, parseSettingsFile, resetSettings, settingsFileOf } from "@thock/settings/features/settings/settings-transfer";

const SETTINGS = {
  theme: "dark",
  language: "it",
  sidebarThreadLimit: 10,
  uiFontSize: 18,
  contentFontSize: 14,
  codeFontSize: 13,
  uiFontWeight: "standard",
  fontFamily: "custom",
  fontFile: "/home/someone/Font.ttf",
  codeFontFamily: "",
  codeFontFile: "",
  composerSendShortcut: "enter",
  notificationsEnabled: null,
  claudeBin: "/opt/claude",
  codexHome: "/home/someone/.codex",
  terminalShellPath: "/usr/bin/fish",
  workspaceAliases: { w1: "Client name" },
  customModels: { claude: ["private-model"] },
} as unknown as AppSettings;

const fileWith = (over: Record<string, unknown>) =>
  JSON.stringify({ format: "kitsubi-settings", version: 1, settings: {}, interface: {}, zoom: 100, chatWidth: 750, ...over });

beforeEach(() => {
  localStorage.clear();
  resetUiPrefsCache();
  mocks.getAppSettings.mockReset().mockResolvedValue(SETTINGS);
  mocks.updateAppSettings.mockReset().mockResolvedValue(null);
  mocks.pickFile.mockReset();
  mocks.readFile.mockReset();
});
afterEach(() => {
  localStorage.clear();
  resetUiPrefsCache();
});

describe("settings file", () => {
  it("carries the choices and nothing that belongs to this computer", () => {
    const file = settingsFileOf(SETTINGS);
    expect(file.settings).toMatchObject({ theme: "dark", language: "it", sidebarThreadLimit: 10, uiFontSize: 18 });
    // A font loaded from a file is not on the other computer.
    expect(file.settings.fontFamily).toBeUndefined();
    const text = JSON.stringify(file);
    for (const secret of ["/home/someone", "/opt/claude", "/usr/bin/fish", "Client name", "private-model"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("reads back what it wrote", () => {
    setUiPref("maxRunning", 8);
    const file = settingsFileOf(SETTINGS);
    expect(parseSettingsFile(JSON.stringify(file), SETTINGS)).toEqual(file);
  });

  it("refuses a file that is not one of ours", () => {
    for (const text of ["", "not json", "[]", "null", "{}", fileWith({ format: "other" }), fileWith({ version: 99 })]) {
      expect(() => parseSettingsFile(text, SETTINGS)).toThrow("settings_file");
    }
  });

  it("takes only known choices of the right kind", () => {
    const parsed = parseSettingsFile(
      fileWith({
        settings: {
          theme: "light", sidebarThreadLimit: "many", language: { x: 1 }, composerSendShortcut: null,
          notificationsEnabled: false, claudeBin: "/tmp/evil", terminalShellPath: "/tmp/evil", codexHome: "/tmp/evil",
        },
        interface: { maxRunning: 999, clock: "12", openFilesWith: "system", unknown: true },
        zoom: 9999,
        chatWidth: 123,
      }),
      SETTINGS,
    );
    expect(parsed.settings).toEqual({ theme: "light", notificationsEnabled: false });
    expect(parsed.interface).toEqual({ ...UI_PREFS_DEFAULTS, clock: "12" });
    expect(parsed.zoom).toBe(100);
    expect(parsed.chatWidth).toBe(750);
  });
});

describe("importSettings", () => {
  it("does nothing when the dialog is closed", async () => {
    mocks.pickFile.mockResolvedValue(null);
    await expect(importSettings("Load")).resolves.toBe(false);
    expect(mocks.updateAppSettings).not.toHaveBeenCalled();
  });

  it("changes nothing on a file it cannot read", async () => {
    mocks.pickFile.mockResolvedValue("/tmp/x.json");
    mocks.readFile.mockResolvedValue({ text: "{}" });
    setUiPref("clock", "24");
    await expect(importSettings("Load")).rejects.toThrow("settings_file");
    expect(mocks.updateAppSettings).not.toHaveBeenCalled();
    expect(readUiPrefs().clock).toBe("24");
  });

  it("puts the choices over what is here and leaves the rest", async () => {
    mocks.pickFile.mockResolvedValue("/tmp/x.json");
    mocks.readFile.mockResolvedValue({ text: fileWith({ settings: { sidebarThreadLimit: 20 }, interface: { clock: "12" } }) });
    await expect(importSettings("Load")).resolves.toBe(true);
    expect(mocks.updateAppSettings).toHaveBeenCalledWith(
      expect.objectContaining({ sidebarThreadLimit: 20, theme: "dark", claudeBin: "/opt/claude" }),
    );
    expect(readUiPrefs().clock).toBe("12");
  });
});

describe("resetSettings", () => {
  it("leaves the backend its defaults and keeps projects, engines and chats", async () => {
    setUiPref("maxRunning", 2);
    mocks.getAppSettings
      .mockResolvedValueOnce(SETTINGS)
      .mockResolvedValue({ ...SETTINGS, theme: "system", language: "system", fontFamily: "", uiFontSize: 16 });
    await resetSettings();
    const calls = mocks.updateAppSettings.mock.calls as unknown as [Record<string, unknown>][];
    const saved = calls[0]![0];
    for (const key of ["theme", "uiFontSize", "language", "terminalShellPath"]) expect(key in saved).toBe(false);
    expect(saved).toMatchObject({ claudeBin: "/opt/claude", workspaceAliases: { w1: "Client name" } });
    expect(readUiPrefs()).toEqual(UI_PREFS_DEFAULTS);
  });
});
