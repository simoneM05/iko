import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings } from "@thock/ipc";

// The pages read settings on mount; updateAppSettings is the
// persistence assertion point; readFontFile delivers the uploaded bytes.
const { getAppSettings, updateAppSettings, readFontFile, pickFile, platform } = vi.hoisted(() => ({
  platform: { isWeb: false },
  getAppSettings: vi.fn(),
  updateAppSettings: vi.fn(async () => null),
  readFontFile: vi.fn(async () => btoa("\x00\x01\x00\x00fake-font-bytes")),
  pickFile: vi.fn(async () => null as string | null),
}));
vi.mock("@thock/ipc", () => ({
  ipc: new Proxy(
    { getAppSettings, updateAppSettings, readFontFile },
    {
      get: (target, prop) =>
        prop in target ? Reflect.get(target, prop) : async () => null,
    },
  ),
}));
vi.mock("@thock/ipc/platform", () => ({
  IS_WINDOWS: false,
  // The window transparency rows are Linux only (window-chrome.test.tsx).
  IS_LINUX: false,
  get isWeb() { return platform.isWeb; },
  pickFile,
  // zoom.ts funnels through the platform shim; a plain stub keeps the zoom row
  // testable without Tauri's webview API.
  setWebviewZoom: vi.fn(),
}));
// Render as the native desktop client (jsdom otherwise looks like the web
// bridge, which skips the zoom shortcut wiring).
vi.mock("@thock/ipc/transport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc/transport")>()),
  get isWeb() { return platform.isWeb; },
}));

import i18n from "@thock/i18n";
import {
  applyFontPreferences,
  codeFontStack,
  CUSTOM_CODE_FONT_FAMILY,
  CUSTOM_UI_FONT_FAMILY,
  DEFAULT_CODE_FONT_STACK,
  ensureCustomFontLoaded,
  FONT_CHANGE_EVENT,
  isValidFontFamily,
  readCachedFontPreferences,
  UI_SYSTEM_STACK,
  uiFontStack,
} from "@thock/workbench/features/settings/font";
import { AppearanceAppSection } from "@thock/settings/features/settings/AppearanceAppSection";
import { AppearanceChatSection } from "@thock/settings/features/settings/AppearanceChatSection";
import { themesForScheme } from "@thock/themes/theme";
import { readChatColumnWidth } from "@thock/chat/features/chat/chat-column";
import { useChatStore } from "@thock/chat/features/chat/store";
import { terminalFontFamily } from "@thock/terminal/features/terminal/appearance";
import { changeZoom, onZoomChange, readZoomPct, ZOOM_KEY } from "@thock/ipc/zoom";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
/** jsdom has neither FontFace nor document.fonts; the app registers uploaded
 *  files through them, so the test keeps a set of registered faces. */
const registeredFaces = new Set<{ family: string }>();
class FakeFontFace {
  family: string;
  source: unknown;
  constructor(family: string, source: unknown) {
    this.family = family;
    this.source = source;
  }
  async load() {
    return this;
  }
}
vi.stubGlobal("FontFace", FakeFontFace);
Object.defineProperty(document, "fonts", {
  configurable: true,
  value: {
    add: (face: { family: string }) => void registeredFaces.add(face),
    delete: (face: { family: string }) => void registeredFaces.delete(face),
    has: (face: { family: string }) => registeredFaces.has(face),
  },
});

const SETTINGS = {
  theme: "light",
  titlebar: "native",
  language: "system",
  sidebarThreadLimit: 5,
  uiFontSize: 16,
  contentFontSize: 14,
  codeFontSize: 13,
  uiFontWeight: "standard",
  fontFamily: "",
  fontFile: "",
  codeFontFamily: "",
  codeFontFile: "",
  composerSendShortcut: "enter",
  thinkingAutoCollapse: true,
  customModels: {},
} as unknown as AppSettings;

/** react-aria pairs pointerdown + click when PointerEvent exists and the
 *  mousedown/up pair otherwise; dispatching the whole sequence keeps presses
 *  working regardless of the jsdom code path (same pattern as
 *  PluginScreenshotCarousel.test.tsx). */
async function press(el: Element) {
  await act(async () => {
    for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    }
  });
}

/** Let every pending async step (dialog → read → FontFace → save) settle. */
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function row(anchor: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-setting-anchor="${anchor}"]`);
  if (!el) throw new Error(`row not rendered: ${anchor}`);
  return el;
}

/** Open a row's Select and pick the option with the given text. */
async function selectOption(anchor: string, optionText: string) {
  const trigger = row(anchor).querySelectorAll("button")[0];
  if (!trigger) throw new Error(`no select trigger in row ${anchor}`);
  await press(trigger);
  const option = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (el) => el.textContent?.trim() === optionText,
  );
  if (!option) throw new Error(`option not rendered: ${optionText}`);
  await press(option);
}

async function editSize(anchor: string, value: string) {
  const input = row(anchor).querySelector("input")!;
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => input.blur());
  await flush();
}

/** The file-picker button is the second control in a custom-mode font row. */
function fileButton(anchor: string): HTMLElement {
  const button = row(anchor).querySelectorAll("button")[1];
  if (!button) throw new Error(`no file picker in row ${anchor}`);
  return button;
}

describe("font preference stacks", () => {
  it("maps system-default/custom values to CSS family stacks", () => {
    expect(uiFontStack("")).toBeNull();
    expect(uiFontStack("custom")).toBe(
      `"${CUSTOM_UI_FONT_FAMILY}", ${UI_SYSTEM_STACK}`,
    );
    expect(codeFontStack("")).toBeNull();
    expect(codeFontStack("custom")).toContain(`"${CUSTOM_CODE_FONT_FAMILY}"`);
    // The legacy system option remains a default alias; family names are now usable.
    expect(uiFontStack("system")).toBeNull();
    expect(codeFontStack("system")).toBeNull();
    expect(uiFontStack("LXGW WenKai")).toContain("LXGW WenKai");
  });

  it("rejects declarations, CSS variables and resets while allowing local font lists", () => {
    for (const family of ['"Maple Mono", monospace', 'Microsoft YaHei', '"苹方", sans-serif', '"Family, With Commas"']) {
      expect(isValidFontFamily(family)).toBe(true);
    }
    for (const family of ['font-family: monospace;', 'Foo; color: red', 'var(--font-sans)', 'inherit', 'unset', 'revert', 'Foo\nBar']) {
      expect(isValidFontFamily(family)).toBe(false);
    }
  });

  it("preserves typed CSS font-family lists without reading an uploaded file", () => {
    readFontFile.mockClear();
    const family = '"Maple Mono", "Microsoft YaHei", monospace';
    applyFontPreferences({
      fontFamily: '"Microsoft YaHei", sans-serif',
      codeFontFamily: family,
      fontFile: "/tmp/remembered-ui.ttf",
      codeFontFile: "/tmp/remembered-code.ttf",
    });
    expect(document.documentElement.style.getPropertyValue("--font-inter")).toContain('"Microsoft YaHei"');
    expect(document.documentElement.style.getPropertyValue("--font-mono-source")).toContain(family);
    expect(readCachedFontPreferences().codeFontFamily).toBe(family);
    expect(terminalFontFamily()).toContain(family);
    expect(readFontFile).not.toHaveBeenCalled();
  });

  it("applies preferences to root variables, mirrors storage, and notifies", () => {
    let notified = 0;
    const listener = () => {
      notified += 1;
    };
    window.addEventListener(FONT_CHANGE_EVENT, listener);
    try {
      applyFontPreferences({
        fontFamily: "custom",
        codeFontFamily: "custom",
        fontFile: "/tmp/My Font.ttf",
        codeFontFile: "/tmp/My Code.ttf",
      });
      const style = document.documentElement.style;
      expect(style.getPropertyValue("--font-inter")).toContain(`"${CUSTOM_UI_FONT_FAMILY}"`);
      expect(style.getPropertyValue("--font-mono-source")).toContain(
        `"${CUSTOM_CODE_FONT_FAMILY}"`,
      );
      expect(readCachedFontPreferences()).toEqual({
        uiFontSize: 16,
        contentFontSize: 14,
        codeFontSize: 13,
        uiFontWeight: "standard",
        fontFamily: "custom",
        codeFontFamily: "custom",
        fontFile: "/tmp/My Font.ttf",
        codeFontFile: "/tmp/My Code.ttf",
      });
      expect(notified).toBe(1);

      // Back to System default: the variables are removed so theme.css wins again.
      applyFontPreferences({
        fontFamily: "",
        codeFontFamily: "",
        fontFile: "",
        codeFontFile: "",
      });
      expect(style.getPropertyValue("--font-inter")).toBe("");
      expect(style.getPropertyValue("--font-mono-source")).toBe("");
      expect(notified).toBe(2);
    } finally {
      window.removeEventListener(FONT_CHANGE_EVENT, listener);
    }
  });

  it("normalizes the legacy system value to System default in the mirror", () => {
    applyFontPreferences({
      fontFamily: "system",
      codeFontFamily: "system",
      fontFile: "/tmp/remembered.ttf",
      codeFontFile: "",
    });
    expect(document.documentElement.style.getPropertyValue("--font-inter")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--font-mono-source")).toBe("");
    // The remembered path survives so switching back to Custom re-applies it.
    expect(readCachedFontPreferences()).toEqual({
      uiFontSize: 16,
      contentFontSize: 14,
      codeFontSize: 13,
      uiFontWeight: "standard",
      fontFamily: "",
      codeFontFamily: "",
      fontFile: "/tmp/remembered.ttf",
      codeFontFile: "",
    });
  });

  it("older font loads cannot replace a newer registered face", async () => {
    const olderSource = btoa("older-font");
    const latestSource = btoa("latest-font");
    let resolveOlder!: (value: string) => void;
    readFontFile.mockImplementationOnce(() => new Promise<string>((resolve) => { resolveOlder = resolve; }));
    readFontFile.mockResolvedValueOnce(latestSource);
    const older = ensureCustomFontLoaded("ui", "/tmp/older-face.ttf", { force: true });
    await ensureCustomFontLoaded("ui", "/tmp/latest-face.ttf", { force: true });
    resolveOlder(olderSource);
    await older;
    const active = [...registeredFaces].find((face) => face.family === CUSTOM_UI_FONT_FAMILY) as FakeFontFace;
    expect(new TextDecoder().decode(active.source as Uint8Array)).toBe("latest-font");
  });

  it("terminal font follows the shared code font stack", () => {
    applyFontPreferences({
      fontFamily: "",
      codeFontFamily: "",
      fontFile: "",
      codeFontFile: "",
    });
    expect(terminalFontFamily()).toBe(DEFAULT_CODE_FONT_STACK);
    applyFontPreferences({
      fontFamily: "",
      codeFontFamily: "custom",
      fontFile: "",
      codeFontFile: "/tmp/MapleMono.ttf",
    });
    expect(terminalFontFamily()).toBe(codeFontStack("custom"));
    applyFontPreferences({
      fontFamily: "",
      codeFontFamily: "",
      fontFile: "",
      codeFontFile: "",
    });
  });
});

describe("interface zoom", () => {
  beforeEach(() => localStorage.removeItem(ZOOM_KEY));

  it("snaps to the step grid, clamps to bounds, and notifies listeners", () => {
    const seen: number[] = [];
    const off = onZoomChange((pct) => seen.push(pct));
    try {
      expect(changeZoom(124)).toBe(120);
      expect(changeZoom(999)).toBe(200);
      expect(changeZoom(1)).toBe(50);
      expect(seen).toEqual([120, 200, 50]);
      expect(readZoomPct()).toBe(50);
    } finally {
      off();
    }
  });

  it("falls back to 100 on missing or corrupt storage", () => {
    expect(readZoomPct()).toBe(100);
    localStorage.setItem(ZOOM_KEY, "not-a-number");
    expect(readZoomPct()).toBe(100);
    localStorage.setItem(ZOOM_KEY, "9999");
    expect(readZoomPct()).toBe(100);
  });
});

describe("Appearance rows", () => {
  let container: HTMLDivElement;
  let root: Root;

  async function mount(settings: Partial<AppSettings> = {}, Page: () => JSX.Element = AppearanceAppSection) {
    getAppSettings.mockResolvedValue({ ...structuredClone(SETTINGS), ...settings });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<Page />);
    });
  }

  beforeEach(async () => {
    platform.isWeb = false;
    localStorage.clear();
    registeredFaces.clear();
    document.documentElement.style.removeProperty("--font-inter");
    document.documentElement.style.removeProperty("--font-mono-source");
    updateAppSettings.mockClear();
    readFontFile.mockClear();
    pickFile.mockReset();
    pickFile.mockResolvedValue(null);
    await mount();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("independent px sizes and weight persist and restore before paint", async () => {
    await press(row("typographyAdvanced"));
    await editSize("uiFontSize", "18");
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ uiFontSize: 18 }));
    expect(document.documentElement.style.getPropertyValue("--ui-font-scale")).toBe("1.125");
    getAppSettings.mockResolvedValue({ ...SETTINGS, uiFontSize: 18 });
    await editSize("codeFontSize", "15");
    expect(document.documentElement.style.getPropertyValue("--code-font-size")).toBe("15px");
    getAppSettings.mockResolvedValue({ ...SETTINGS, uiFontSize: 18, codeFontSize: 15 });
    await selectOption("uiFontWeight", i18n.t("settings.uiFontWeight_medium"));
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      uiFontSize: 18, contentFontSize: 14, codeFontSize: 15, uiFontWeight: "medium",
    }));
    const cached = readCachedFontPreferences();
    document.documentElement.removeAttribute("style");
    applyFontPreferences(cached);
    expect(document.documentElement.style.getPropertyValue("--ui-font-scale")).toBe("1.125");
    expect(document.documentElement.style.getPropertyValue("--code-font-size")).toBe("15px");
    expect(document.documentElement.style.getPropertyValue("--ui-font-weight-offset")).toBe("100");
    expect(terminalFontFamily()).toBe(DEFAULT_CODE_FONT_STACK);
  });

  it("a failed typography save restores the applied preference and shows the error", async () => {
    await press(row("typographyAdvanced"));
    updateAppSettings.mockRejectedValueOnce(new Error("write failed"));
    await editSize("uiFontSize", "20");
    expect(document.documentElement.style.getPropertyValue("--ui-font-scale")).toBe("1");
    expect(readCachedFontPreferences().uiFontSize).toBe(16);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("write failed");
  });

  it("invalid sizes keep the current value without saving", async () => {
    await press(row("typographyAdvanced"));
    for (const value of ["", "9", "33", "14.5"]) {
      await editSize("codeFontSize", value);
      expect(row("codeFontSize").querySelector("input")?.value).toBe("13");
    }
    expect(updateAppSettings).not.toHaveBeenCalled();
  });

  const resetButton = () =>
    [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === i18n.t("prefs.look.reset"),
    );

  it("offers the way back only once something changed, and takes it in one save", async () => {
    await act(async () => root.unmount());
    container.remove();
    await mount({ theme: "system" });
    expect(resetButton()).toBeUndefined();

    await act(async () => root.unmount());
    container.remove();
    const saved = { theme: "dark", uiFontSize: 20, codeFontFamily: '"Consolas", monospace', codeFontFile: "/tmp/kept.ttf", contentFontSize: 18 };
    await mount(saved);
    await press(resetButton()!);
    await flush();
    expect(updateAppSettings).toHaveBeenCalledTimes(1);
    // The other tabs keep theirs, and an uploaded file stays remembered.
    expect(updateAppSettings).toHaveBeenCalledWith(expect.objectContaining({
      theme: "system", uiFontSize: 16, codeFontSize: 13, uiFontWeight: "standard", codeFontFamily: "",
      codeFontFile: "/tmp/kept.ttf", contentFontSize: 18,
    }));
    expect(resetButton()).toBeUndefined();
  });

  it("a reset that cannot be saved puts everything back", async () => {
    await act(async () => root.unmount());
    container.remove();
    await mount({ theme: "dark", uiFontSize: 20 });
    updateAppSettings.mockRejectedValueOnce(new Error("disk full"));
    await press(resetButton()!);
    await flush();
    expect(document.documentElement.style.getPropertyValue("--ui-font-scale")).toBe("1.25");
    expect(resetButton()).toBeDefined();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("disk full");
  });

  it("web hides upload mode but keeps custom family input available", async () => {
    await act(async () => root.unmount());
    container.remove();
    platform.isWeb = true;
    await mount({ fontFamily: "custom", fontFile: "/tmp/desktop-only.ttf" });
    const trigger = row("fontFamily").querySelector("button")!;
    // The web client cannot read the uploaded file, but the dropdown still honestly shows "Custom" (disabled) instead of pretending to be the default.
    expect(trigger.textContent).toContain(i18n.t("settings.fontCustom"));
    await press(trigger);
    const options = [...document.querySelectorAll('[role="option"]')].map((el) => el.textContent?.trim());
    expect(options).toContain(i18n.t("settings.fontCustomFamily"));
    expect(options).toContain(i18n.t("settings.fontCustom"));
    const uploadOption = [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.trim() === i18n.t("settings.fontCustom"))!;
    expect(uploadOption.getAttribute("aria-disabled")).toBe("true");
    const familyOption = [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.trim() === i18n.t("settings.fontCustomFamily"))!;
    await press(familyOption);
    await editSize("fontFamily", '"Microsoft YaHei", sans-serif');
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ fontFamily: '"Microsoft YaHei", sans-serif' }));
    expect(readFontFile).not.toHaveBeenCalled();
  });

  it("returning to upload retries a remembered file and reports load failure", async () => {
    await act(async () => root.unmount());
    container.remove();
    await mount({ fontFile: "/tmp/retry-remembered.ttf" });
    readFontFile.mockRejectedValueOnce("font.err.read_failed");
    await selectOption("fontFamily", i18n.t("settings.fontCustom"));
    await flush();
    expect(updateAppSettings).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(i18n.t("settings.fontErrRead"));
    await selectOption("fontFamily", i18n.t("settings.fontDefault"));
    updateAppSettings.mockClear();
    await selectOption("fontFamily", i18n.t("settings.fontCustom"));
    await flush();
    expect(readFontFile).toHaveBeenCalledTimes(2);
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ fontFamily: "custom" }));
  });

  it("Custom font family has a separate input and persists on blur without file reads", async () => {
    await selectOption("fontFamily", i18n.t("settings.fontCustomFamily"));
    const input = row("fontFamily").querySelector("input")!;
    expect(input.disabled).toBe(false);
    expect(fileButton("fontFamily").getAttribute("disabled")).not.toBeNull();
    expect(row("fontFamily").textContent).not.toContain("Enter a local font");
    await editSize("fontFamily", '"Microsoft YaHei", sans-serif');
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      fontFamily: '"Microsoft YaHei", sans-serif',
    }));
    expect(readFontFile).not.toHaveBeenCalled();
    expect(pickFile).not.toHaveBeenCalled();
    expect(document.documentElement.style.getPropertyValue("--font-inter")).toContain('"Microsoft YaHei"');
    expect(row("fontFamily").textContent).toContain(i18n.t("settings.fontCustomFamily"));
  });

  it("invalid family input shows only an error and leaves settings intact", async () => {
    await selectOption("codeFontFamily", i18n.t("settings.fontCustomFamily"));
    await editSize("codeFontFamily", "font-family: Foo;");
    expect(updateAppSettings).not.toHaveBeenCalled();
    expect(row("codeFontFamily").textContent).toContain(i18n.t("settings.fontFamilyInvalid"));
    expect(document.documentElement.style.getPropertyValue("--font-mono-source")).toBe("");
  });

  it("a failed font-family save restores the font and cache", async () => {
    await selectOption("codeFontFamily", i18n.t("settings.fontCustomFamily"));
    updateAppSettings.mockRejectedValueOnce(new Error("font save failed"));
    await editSize("codeFontFamily", '"Maple Mono", monospace');
    expect(readCachedFontPreferences().codeFontFamily).toBe("");
    expect(document.documentElement.style.getPropertyValue("--font-mono-source")).toBe("");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("font save failed");
  });

  it("stored family lists open in the family category, not upload mode", async () => {
    await act(async () => root.unmount());
    container.remove();
    await mount({ codeFontFamily: '"Consolas", monospace', codeFontFile: "/tmp/remembered.ttf" });
    expect(row("codeFontFamily").textContent).toContain(i18n.t("settings.fontCustomFamily"));
    expect(row("codeFontFamily").querySelector("input")?.value).toBe('"Consolas", monospace');
    expect(fileButton("codeFontFamily").getAttribute("disabled")).not.toBeNull();
    expect(readFontFile).not.toHaveBeenCalled();
    await selectOption("codeFontFamily", i18n.t("settings.fontCustom"));
    await flush();
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ codeFontFamily: "custom" }));
    expect(readFontFile).toHaveBeenCalledWith("/tmp/remembered.ttf");
    expect(row("codeFontFamily").querySelector("input")?.disabled).toBe(true);
  });

  it("Custom shows a file picker; picking a font applies and persists it", async () => {
    await selectOption("fontFamily", i18n.t("settings.fontCustom"));
    expect(row("fontFamily").textContent).toContain(i18n.t("settings.fontChooseFile"));
    expect(updateAppSettings).not.toHaveBeenCalled();

    pickFile.mockResolvedValue("/Users/me/Fonts/LXGWWenKai.ttf");
    await press(fileButton("fontFamily"));
    await flush();

    expect(pickFile).toHaveBeenCalledWith(
      i18n.t("settings.fontPickTitle"),
      expect.arrayContaining([
        expect.objectContaining({ extensions: ["ttf", "otf", "ttc", "woff", "woff2"] }),
      ]),
    );
    expect(readFontFile).toHaveBeenCalledWith("/Users/me/Fonts/LXGWWenKai.ttf");
    expect(updateAppSettings).toHaveBeenCalledWith(
      expect.objectContaining({ fontFamily: "custom", fontFile: "/Users/me/Fonts/LXGWWenKai.ttf" }),
    );
    expect(document.documentElement.style.getPropertyValue("--font-inter")).toContain(
      `"${CUSTOM_UI_FONT_FAMILY}"`,
    );
    // The picker now shows the uploaded file instead of the prompt.
    expect(row("fontFamily").textContent).toContain("LXGWWenKai.ttf");
    expect([...registeredFaces].some((face) => face.family === CUSTOM_UI_FONT_FAMILY)).toBe(true);
  });

  it("a cancelled dialog keeps the picker and leaves settings untouched", async () => {
    await selectOption("codeFontFamily", i18n.t("settings.fontCustom"));
    pickFile.mockResolvedValue(null);
    await press(fileButton("codeFontFamily"));
    await flush();
    expect(readFontFile).not.toHaveBeenCalled();
    expect(updateAppSettings).not.toHaveBeenCalled();
    expect(row("codeFontFamily").textContent).toContain(i18n.t("settings.fontChooseFile"));
  });

  it("an unreadable file reports the localized error and keeps the old mode", async () => {
    await selectOption("fontFamily", i18n.t("settings.fontCustom"));
    pickFile.mockResolvedValue("/tmp/not-really-a-font.bin");
    readFontFile.mockRejectedValueOnce("font.err.unsupported");
    await press(fileButton("fontFamily"));
    await flush();

    const alert = document.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain(i18n.t("settings.fontErrUnsupported"));
    expect(updateAppSettings).not.toHaveBeenCalled();
    expect(document.documentElement.style.getPropertyValue("--font-inter")).toBe("");
    expect(row("fontFamily").textContent).toContain(i18n.t("settings.fontChooseFile"));
  });

  it("returning to Custom re-applies the remembered file without a new pick", async () => {
    await act(async () => root.unmount());
    container.remove();
    await mount({ fontFile: "/Users/me/Fonts/Remembered.otf" });

    await selectOption("fontFamily", i18n.t("settings.fontCustom"));
    await flush();

    expect(pickFile).not.toHaveBeenCalled();
    expect(readFontFile).toHaveBeenCalledWith("/Users/me/Fonts/Remembered.otf");
    expect(updateAppSettings).toHaveBeenCalledWith(
      expect.objectContaining({ fontFamily: "custom" }),
    );
    expect(row("fontFamily").textContent).toContain("Remembered.otf");
  });

  it("shows a stored uploaded file name in custom mode", async () => {
    await act(async () => root.unmount());
    container.remove();
    await mount({ fontFamily: "custom", fontFile: "/Users/me/Fonts/Already On.ttf" });
    expect(row("fontFamily").textContent).toContain("Already On.ttf");
    expect(row("fontFamily").textContent).toContain(i18n.t("settings.fontCustom"));
  });

  it("switching back to System default clears the custom stack and persists the default", async () => {
    await act(async () => root.unmount());
    container.remove();
    await mount({ codeFontFamily: "custom", codeFontFile: "/tmp/MyCode.ttf" });
    // The row opens in custom mode with the remembered file…
    expect(row("codeFontFamily").textContent).toContain("MyCode.ttf");
    // …and the merged System default option drops the custom stack again.
    await selectOption("codeFontFamily", i18n.t("settings.fontDefault"));
    expect(updateAppSettings).toHaveBeenCalledWith(
      expect.objectContaining({ codeFontFamily: "" }),
    );
    expect(document.documentElement.style.getPropertyValue("--font-mono-source")).toBe("");
  });

  const radiosOf = (label: string) =>
    [...container.querySelectorAll<HTMLElement>(`[role="radiogroup"][aria-label="${label}"] [role="radio"]`)];
  const checkedOf = (label: string) => radiosOf(label).map((radio) => radio.getAttribute("aria-checked"));
  const LIGHT = () => i18n.t("prefs.look.whenLight");
  const DARK = () => i18n.t("prefs.look.whenDark");
  const picture = () => container.querySelector<HTMLElement>('[data-testid="app-preview"]')!;

  it("light, dark or as the system is a choice of three that saves the mode", async () => {
    const scheme = i18n.t("pages.simple.look.scheme");
    expect(row("theme").contains(radiosOf(scheme)[0]!)).toBe(true);
    expect(radiosOf(scheme).map((radio) => radio.textContent)).toEqual([
      i18n.t("settings.themeLight"),
      i18n.t("settings.themeDark"),
      i18n.t("prefs.asSystem"),
    ]);
    expect(checkedOf(scheme)).toEqual(["true", "false", "false"]);

    await press(radiosOf(scheme)[1]!);
    await flush();
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ theme: "dark" }));
    expect(checkedOf(scheme)).toEqual(["false", "true", "false"]);
  });

  it("shows the themes of the scheme in use, and both galleries when the system decides", async () => {
    expect(radiosOf(LIGHT())).toHaveLength(themesForScheme("light").length);
    expect(radiosOf(DARK())).toHaveLength(0);
    await act(async () => root.unmount());
    container.remove();
    await mount({ theme: "system" });
    expect(radiosOf(LIGHT())).toHaveLength(themesForScheme("light").length);
    expect(radiosOf(DARK())).toHaveLength(themesForScheme("dark").length);

    const themes = themesForScheme("dark");
    const index = themes.findIndex((theme) => !theme.native);
    await press(radiosOf(DARK())[index]!);
    await flush();
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ themeDark: themes[index]!.id }));
    expect(checkedOf(DARK())[index]).toBe("true");
  });

  it("a theme under the pointer shows in the picture only, until it is chosen", async () => {
    const themes = themesForScheme("light");
    const before = picture().dataset.theme;
    const other = themes.findIndex((theme) => theme.id !== before);
    const card = radiosOf(LIGHT())[other]!;
    // React builds enter and leave from over and out.
    await act(async () => void card.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })));
    expect(picture().dataset.theme).toBe(themes[other]!.id);
    await act(async () => void card.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body })));
    expect(picture().dataset.theme).toBe(before);
    expect(updateAppSettings).not.toHaveBeenCalled();
  });

  it("the parts of the picture open the tab that changes them", async () => {
    const tab = document.createElement("button");
    tab.setAttribute("role", "tab");
    tab.dataset.tabKey = "appearanceChat";
    const opened = vi.fn();
    tab.onclick = opened;
    document.body.append(tab);
    const zone = (name: string) => container.querySelector<HTMLElement>(`[aria-label="${i18n.t(`pages.simple.look.zone.${name}`)}"]`)!;
    expect(zone("app").getAttribute("aria-current")).toBe("true");
    await press(zone("app"));
    expect(opened).not.toHaveBeenCalled();
    await press(zone("chat"));
    expect(opened).toHaveBeenCalledTimes(1);
    tab.remove();
  });

  it("zoom select writes the shared zoom storage the status bar reads", async () => {
    await selectOption("uiZoom", "120%");
    expect(readZoomPct()).toBe(120);
  });

  it("reply size follows the slider in the picture and is saved once, when let go", async () => {
    await act(async () => root.unmount());
    container.remove();
    await mount({ contentFontSize: 14 }, AppearanceChatSection);
    const slider = row("contentFontSize").querySelector<HTMLInputElement>('input[type="range"]')!;
    const drag = (value: number) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(slider, String(value));
        slider.dispatchEvent(new Event("input", { bubbles: true }));
      });
    const release = async () => {
      await act(async () => void slider.dispatchEvent(new MouseEvent("pointerup", { bubbles: true })));
      await flush();
    };
    const replySize = () => picture().querySelector("code")!.parentElement!.style.fontSize;
    const start = replySize();
    for (const value of [15, 16, 17]) await drag(value);
    expect(replySize()).not.toBe(start);
    expect(updateAppSettings).not.toHaveBeenCalled();
    await release();
    expect(updateAppSettings).toHaveBeenCalledTimes(1);
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ contentFontSize: 17 }));
    expect(document.documentElement.style.getPropertyValue("--content-font-scale")).toBe(String(17 / 14));

    updateAppSettings.mockRejectedValueOnce(new Error("disk full"));
    await drag(12);
    await release();
    expect(slider.value).toBe("17");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("disk full");
  });

  it("the old wide layout reads as the full width, and another width turns it off", async () => {
    await act(async () => root.unmount());
    container.remove();
    await mount({ chatWideLayout: true }, AppearanceChatSection);
    expect(row("chatColumnWidth").textContent).toContain(i18n.t("prefs.look.width.full"));
    await selectOption("chatColumnWidth", i18n.t("prefs.look.width.medium"));
    await flush();
    expect(readChatColumnWidth()).toBe(960);
    expect(useChatStore.getState().wideLayout).toBe(false);
    expect(updateAppSettings).toHaveBeenLastCalledWith(expect.objectContaining({ chatWideLayout: false }));
  });
});
