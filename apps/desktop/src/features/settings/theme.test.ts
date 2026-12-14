import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Models WebView2 on Windows: `prefers-color-scheme` follows the window theme
 * while the window is pinned, and the OS setting only while it is not.
 * `set_window_theme` is the only thing that pins it (see
 * crates/thock-settings/src/settings.rs): tao then ignores later OS flips entirely.
 */
const webview = vi.hoisted(() => ({
  osDark: false,
  pinned: null as "dark" | "light" | null,
  listeners: [] as Array<() => void>,
  setWindowTheme: vi.fn(),
  getAppSettings: vi.fn(),
  updateAppSettings: vi.fn(),
}));

vi.mock("@thock/ipc", () => ({
  ipc: {
    setWindowTheme: (requested: unknown) => {
      webview.setWindowTheme(requested);
      const before = webview.pinned ? webview.pinned === "dark" : webview.osDark;
      if (requested === "system") webview.pinned = null;
      else if (requested === "dark" || requested === true) webview.pinned = "dark";
      else if (requested === "light" || requested === false) webview.pinned = "light";
      const after = webview.pinned ? webview.pinned === "dark" : webview.osDark;
      if (after !== before) for (const notify of [...webview.listeners]) notify();
      return Promise.resolve();
    },
    getAppSettings: (...args: unknown[]) => webview.getAppSettings(...args),
    updateAppSettings: (...args: unknown[]) => webview.updateAppSettings(...args),
  },
}));

import {
  applyAppearance,
  bindSystemThemeSync,
  readCachedAppearance,
  resolveAppearance,
  resolveTheme,
  themesForScheme,
} from "@thock/themes/theme";

const mediaQuery = {
  get matches() {
    return webview.pinned ? webview.pinned === "dark" : webview.osDark;
  },
  addEventListener: (_event: string, listener: () => void) => {
    webview.listeners.push(listener);
  },
  removeEventListener: (_event: string, listener: () => void) => {
    webview.listeners = webview.listeners.filter((other) => other !== listener);
  },
};

const painted = () => document.documentElement.classList.contains("dark");
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => mediaQuery);
  webview.osDark = false;
  webview.pinned = null;
  webview.listeners = [];
  webview.setWindowTheme.mockClear();
  webview.getAppSettings.mockReset();
  webview.updateAppSettings.mockReset();
  document.documentElement.classList.remove("dark");
  document.documentElement.removeAttribute("data-thock-theme");
  document.documentElement.removeAttribute("data-thock-read");
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("resolveTheme", () => {
  it("resolves Follow system from the OS and explicit modes from the setting", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("light", true)).toBe("light");
    // Unrecognized values fall back to following the system, not to dark.
    expect(resolveTheme("", false)).toBe("light");
  });
});

describe("applyTheme on Windows", () => {
  it("stays light for Follow system when the OS is light and the cached paint was dark", () => {
    // Restart: bootstrap paints the cached theme before settings load.
    window.localStorage.setItem("boardui:theme", "dark");
    applyAppearance({ theme: "dark" }, { syncNative: false });
    expect(painted()).toBe(true);

    // Settings say Follow system and the OS is light.
    webview.osDark = false;
    applyAppearance({ theme: "system" });
    expect(painted()).toBe(false);
  });

  it("asks the native window to follow the OS for Follow system", () => {
    applyAppearance({ theme: "system" });
    expect(webview.setWindowTheme).toHaveBeenLastCalledWith("system");
  });

  it("keeps explicit light/dark fixed regardless of the OS", () => {
    webview.osDark = true;
    applyAppearance({ theme: "light" });
    expect(painted()).toBe(false);
    expect(webview.setWindowTheme).toHaveBeenLastCalledWith("light");

    webview.osDark = false;
    applyAppearance({ theme: "dark" });
    expect(painted()).toBe(true);
    expect(webview.setWindowTheme).toHaveBeenLastCalledWith("dark");
  });

  it("does not pin the native window from the pre-paint cache", () => {
    applyAppearance({ theme: "dark" }, { syncNative: false });
    expect(webview.setWindowTheme).not.toHaveBeenCalled();
  });
});

describe("bindSystemThemeSync", () => {
  it("repaints on an OS flip when the setting is Follow system", async () => {
    webview.getAppSettings.mockResolvedValue({ theme: "system" });
    const stop = bindSystemThemeSync();

    webview.osDark = true;
    for (const notify of [...webview.listeners]) notify();
    await flush();

    expect(painted()).toBe(true);
    stop();
  });

  it("leaves an explicit theme alone on an OS flip", async () => {
    webview.getAppSettings.mockResolvedValue({ theme: "dark" });
    const stop = bindSystemThemeSync();

    applyAppearance({ theme: "dark" });
    webview.osDark = false;
    for (const notify of [...webview.listeners]) notify();
    await flush();

    expect(painted()).toBe(true);
    expect(webview.setWindowTheme).toHaveBeenLastCalledWith("dark");
    stop();
  });
});

const themeAttr = () => document.documentElement.getAttribute("data-thock-theme");

describe("resolveAppearance (temi Thock)", () => {
  it("senza i campi nuovi resta Classico in entrambi gli schemi", () => {
    // Impostazioni di prima dei temi: solo la modalità.
    expect(resolveAppearance({ theme: "dark" }, false)).toEqual({
      scheme: "dark",
      themeId: "classico",
      replyFont: "theme",
    });
    expect(resolveAppearance({ theme: "system" }, false).themeId).toBe("classico");
  });

  it("lo schema risolto sceglie tra tema per lo scuro e tema per il chiaro", () => {
    const settings = { theme: "system", themeDark: "grafite", themeLight: "carta" };
    expect(resolveAppearance(settings, true)).toMatchObject({ scheme: "dark", themeId: "grafite" });
    expect(resolveAppearance(settings, false)).toMatchObject({ scheme: "light", themeId: "carta" });
    // Una modalità esplicita ignora il sistema.
    expect(resolveAppearance({ ...settings, theme: "light" }, true).themeId).toBe("carta");
  });

  it("un tema dello schema sbagliato o sconosciuto ripiega su Classico", () => {
    expect(resolveAppearance({ theme: "dark", themeDark: "carta" }, false).themeId).toBe("classico");
    expect(resolveAppearance({ theme: "light", themeLight: "sparito" }, false).themeId).toBe("classico");
  });

  it("il carattere delle risposte accetta solo i valori noti", () => {
    expect(resolveAppearance({ theme: "dark", replyFont: "serif" }, false).replyFont).toBe("serif");
    expect(resolveAppearance({ theme: "dark", replyFont: "comic" }, false).replyFont).toBe("theme");
  });

  it("ogni tema è nella lista del suo schema, Classico per primo, e i 7 temi ci sono tutti", () => {
    const dark = themesForScheme("dark").map((theme) => theme.id);
    const light = themesForScheme("light").map((theme) => theme.id);
    expect(dark).toEqual(["classico", "grafite", "rack", "colorway", "notte"]);
    expect(light).toEqual(["classico", "industriale", "carta", "nebbia"]);
  });
});

describe("applyAppearance (temi Thock)", () => {
  it("scrive i token del JSON su <html> per un tema Thock, e li toglie per Classico", () => {
    const style = document.documentElement.style;
    applyAppearance({ theme: "dark", themeDark: "rack" });
    expect(painted()).toBe(true);
    expect(themeAttr()).toBe("rack");
    expect(style.getPropertyValue("--thock-accent")).toBe("#38bdf8");
    expect(style.getPropertyValue("--thock-font-mono")).toContain("IBM Plex Mono");

    applyAppearance({ theme: "dark", themeDark: "classico" });
    expect(painted()).toBe(true);
    expect(themeAttr()).toBeNull();
    expect(style.getPropertyValue("--thock-accent")).toBe("");
  });

  it("il tema segue lo schema quando il sistema cambia", async () => {
    webview.getAppSettings.mockResolvedValue({
      theme: "system",
      themeDark: "notte",
      themeLight: "nebbia",
    });
    const stop = bindSystemThemeSync();

    webview.osDark = true;
    for (const notify of [...webview.listeners]) notify();
    await flush();
    expect(themeAttr()).toBe("notte");

    webview.osDark = false;
    for (const notify of [...webview.listeners]) notify();
    await flush();
    expect(themeAttr()).toBe("nebbia");
    expect(painted()).toBe(false);
    stop();
  });

  it("lascia in cache le scelte per il disegno prima del caricamento", () => {
    applyAppearance({ theme: "light", themeLight: "industriale", themeDark: "grafite", replyFont: "mono" });
    document.documentElement.removeAttribute("data-thock-theme");

    const cached = readCachedAppearance();
    expect(cached).toEqual({
      theme: "light",
      themeDark: "grafite",
      themeLight: "industriale",
      replyFont: "mono",
    });
    applyAppearance(cached!, { syncNative: false });
    expect(themeAttr()).toBe("industriale");
    expect(document.documentElement.getAttribute("data-thock-read")).toBe("mono");
  });

  it("una cache di prima dei temi (solo lo schema) dipinge Classico", () => {
    window.localStorage.setItem("boardui:theme", "dark");
    const cached = readCachedAppearance();
    expect(cached?.theme).toBe("dark");
    applyAppearance(cached!, { syncNative: false });
    expect(painted()).toBe(true);
    expect(themeAttr()).toBeNull();
  });
});
