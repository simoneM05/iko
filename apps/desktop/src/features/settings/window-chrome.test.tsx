import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import type { WindowChrome } from "@thock/ipc";

/**
 * Linux window chrome (issue #79): the transparency setting, its fallback
 * when nothing composites, and the title-bar buttons following the desktop's
 * gtk-decoration-layout. jsdom looks like the web client and its user agent
 * depends on the host, so the platform is pinned to the Linux desktop app.
 */
const native = vi.hoisted(() => ({
  getWindowChrome: vi.fn(),
  getAppSettings: vi.fn(),
  restartApp: vi.fn(),
  chromeListener: null as ((event: { payload: unknown }) => void) | null,
}));

vi.mock("@thock/ipc/platform", () => ({
  IS_LINUX: true,
  IS_WINDOWS: false,
  IS_MAC: false,
  isWeb: false,
}));
vi.mock("@thock/ipc", () => ({
  ipc: {
    getWindowChrome: () => native.getWindowChrome(),
    getAppSettings: () => native.getAppSettings(),
    restartApp: () => native.restartApp(),
  },
}));
vi.mock("@thock/ipc/transport", () => ({
  isWeb: false,
  listen: (name: string, cb: (event: { payload: unknown }) => void) => {
    if (name === "window-chrome://changed") native.chromeListener = cb;
    return Promise.resolve(() => {});
  },
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isMaximized: () => Promise.resolve(false),
    onResized: () => Promise.resolve(() => {}),
    minimize: () => Promise.resolve(),
    toggleMaximize: () => Promise.resolve(),
    close: () => Promise.resolve(),
  }),
}));

import i18n from "@thock/i18n";
import {
  applyWindowChrome,
  DEFAULT_BUTTON_LAYOUT,
  installWindowChrome,
  normalizeWindowOpacity,
  paintsTranslucent,
  parseButtonLayout,
  resetWindowChromeForTests,
  restartNeeded,
  setWindowChromePreference,
  setWindowChromeSnapshotForTests,
  wantsTransparency,
  WINDOW_OPACITY_DEFAULT,
  WINDOW_OPACITY_MAX,
  WINDOW_OPACITY_MIN,
  WINDOW_OPACITY_PRESETS,
} from "@thock/workbench/features/settings/window-chrome";
import { WindowControls } from "@thock/workbench/components/application/window-controls";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chrome = (over: Partial<WindowChrome> = {}): WindowChrome => ({
  builtTransparent: true,
  compositing: true,
  transparent: true,
  buttonLayout: null,
  ...over,
});

const root = document.documentElement;

beforeEach(() => {
  resetWindowChromeForTests();
  root.className = "";
  root.style.removeProperty("--window-opacity");
  native.chromeListener = null;
  native.getWindowChrome.mockReset();
  native.getAppSettings.mockReset();
});

describe("window opacity setting", () => {
  it("defaults to the shipped 84% and keeps every preset inside the bounds", () => {
    expect(WINDOW_OPACITY_DEFAULT).toBe(84);
    expect(WINDOW_OPACITY_PRESETS).toContain(WINDOW_OPACITY_DEFAULT);
    for (const level of WINDOW_OPACITY_PRESETS) {
      expect(level).toBeGreaterThanOrEqual(WINDOW_OPACITY_MIN);
      expect(level).toBeLessThanOrEqual(WINDOW_OPACITY_MAX);
    }
  });

  it("clamps, rounds and replaces garbage with the default", () => {
    expect(normalizeWindowOpacity(undefined)).toBe(84);
    expect(normalizeWindowOpacity(null)).toBe(84);
    expect(normalizeWindowOpacity("90")).toBe(84);
    expect(normalizeWindowOpacity(Number.NaN)).toBe(84);
    expect(normalizeWindowOpacity(Number.POSITIVE_INFINITY)).toBe(84);
    expect(normalizeWindowOpacity(0)).toBe(WINDOW_OPACITY_MIN);
    expect(normalizeWindowOpacity(250)).toBe(WINDOW_OPACITY_MAX);
    expect(normalizeWindowOpacity(77.6)).toBe(78);
    expect(normalizeWindowOpacity(90)).toBe(90);
  });

  it("always lands on an integer in range", () => {
    fc.assert(
      fc.property(fc.double(), (value) => {
        const out = normalizeWindowOpacity(value);
        expect(Number.isInteger(out)).toBe(true);
        expect(out).toBeGreaterThanOrEqual(WINDOW_OPACITY_MIN);
        expect(out).toBeLessThanOrEqual(WINDOW_OPACITY_MAX);
      }),
    );
  });

  it("treats a missing switch (never chosen, older backend) as off", () => {
    expect(wantsTransparency({})).toBe(false);
    expect(wantsTransparency({ windowTransparency: true })).toBe(true);
    expect(wantsTransparency({ windowTransparency: false })).toBe(false);
  });
});

describe("transparency in effect and restarts", () => {
  it("paints see-through only when wanted and the window really is transparent", () => {
    expect(paintsTranslucent(true, chrome())).toBe(true);
    expect(paintsTranslucent(false, chrome())).toBe(false);
    expect(paintsTranslucent(true, chrome({ builtTransparent: false, transparent: false }))).toBe(false);
    // Compositor gone while running: the backend reports transparent=false.
    expect(paintsTranslucent(true, chrome({ compositing: false, transparent: false }))).toBe(false);
    // Before the backend answers, the preference alone decides.
    expect(paintsTranslucent(true, null)).toBe(true);
    expect(paintsTranslucent(false, null)).toBe(false);
  });

  it("asks for a restart only when a restart would change the native window", () => {
    // Turned off on a transparent window: opaque now, complete after restart.
    expect(restartNeeded(false, chrome())).toBe(true);
    // Turned on on a window built opaque, compositor present.
    expect(restartNeeded(true, chrome({ builtTransparent: false, transparent: false }))).toBe(true);
    // Turned on, no compositor: a restart would build it opaque again.
    expect(restartNeeded(true, chrome({ builtTransparent: false, compositing: false, transparent: false }))).toBe(false);
    // Already as asked.
    expect(restartNeeded(true, chrome())).toBe(false);
    expect(restartNeeded(false, chrome({ builtTransparent: false, transparent: false }))).toBe(false);
    expect(restartNeeded(true, null)).toBe(false);
  });
});

describe("parseButtonLayout (gtk-decoration-layout)", () => {
  it.each([
    [":minimize,maximize,close", [], ["minimize", "maximize", "close"]],
    ["close,minimize,maximize:", ["close", "minimize", "maximize"], []],
    ["appmenu:close", [], ["close"]],
    ["close:appmenu", ["close"], []],
    ["icon:minimize,maximize,close", [], ["minimize", "maximize", "close"]],
    ["close,maximize:minimize", ["close", "maximize"], ["minimize"]],
    [" close , minimize : maximize ", ["close", "minimize"], ["maximize"]],
    ["close,close:close,minimize", ["close"], ["minimize"]],
    // No colon: GTK puts everything on the left.
    ["close,minimize", ["close", "minimize"], []],
  ])("%j", (layout, left, right) => {
    expect(parseButtonLayout(layout)).toEqual({ left, right });
  });

  it.each([null, undefined, "", ":", "appmenu:", "menu:spacer", "garbage"])(
    "falls back to the default for %j, so the window keeps a close button",
    (layout) => {
      expect(parseButtonLayout(layout)).toEqual(DEFAULT_BUTTON_LAYOUT);
    },
  );

  it("never repeats a button, never invents one and never leaves the window without buttons", () => {
    const name = fc.constantFrom("minimize", "maximize", "close", "appmenu", "menu", "icon", "spacer", "", " close");
    const side = fc.array(name, { maxLength: 6 }).map((names) => names.join(","));
    const layout = fc.oneof(
      fc.tuple(side, side).map(([left, right]) => `${left}:${right}`),
      side,
      fc.string(),
    );
    fc.assert(
      fc.property(layout, (value) => {
        const { left, right } = parseButtonLayout(value);
        const all = [...left, ...right];
        expect(all.length).toBeGreaterThan(0);
        expect(new Set(all).size).toBe(all.length);
        for (const button of all) expect(["minimize", "maximize", "close"]).toContain(button);
      }),
    );
  });
});

describe("classes on <html>", () => {
  it("applyWindowChrome writes the opaque class and a clamped variable", () => {
    applyWindowChrome(root, { translucent: false, opacity: 30 });
    expect(root.classList.contains("window-opaque")).toBe(true);
    expect(root.style.getPropertyValue("--window-opacity")).toBe(`${WINDOW_OPACITY_MIN}%`);
    applyWindowChrome(root, { translucent: true, opacity: 90 });
    expect(root.classList.contains("window-opaque")).toBe(false);
    expect(root.style.getPropertyValue("--window-opacity")).toBe("90%");
  });

  it("starts opaque (off by default), turns see-through when the window allows, and back off at once", () => {
    root.classList.add("linux-chrome");
    setWindowChromeSnapshotForTests(chrome());
    expect(root.classList.contains("window-opaque")).toBe(true);
    setWindowChromePreference({ wanted: true, opacity: 72 });
    expect(root.classList.contains("window-opaque")).toBe(false);
    expect(root.style.getPropertyValue("--window-opacity")).toBe("72%");
    setWindowChromePreference({ wanted: false });
    expect(root.classList.contains("window-opaque")).toBe(true);
  });

  it("does not touch <html> outside the Linux desktop chrome", () => {
    setWindowChromePreference({ wanted: false });
    expect(root.classList.contains("window-opaque")).toBe(false);
  });
});

describe("installWindowChrome", () => {
  // A macrotask: every promise the install chained has settled by then.
  const flush = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

  it("reads the native state and the setting, and follows compositor changes", async () => {
    native.getWindowChrome.mockResolvedValue(chrome());
    native.getAppSettings.mockResolvedValue({ windowTransparency: true, windowOpacity: 250 });
    installWindowChrome();
    await flush();
    expect(root.classList.contains("linux-chrome")).toBe(true);
    expect(root.classList.contains("window-opaque")).toBe(false);
    expect(root.style.getPropertyValue("--window-opacity")).toBe(`${WINDOW_OPACITY_MAX}%`);
    expect(native.chromeListener).not.toBeNull();

    // The compositor stops: the window would show black, so go opaque.
    act(() => native.chromeListener!({ payload: chrome({ compositing: false, transparent: false }) }));
    expect(root.classList.contains("window-opaque")).toBe(true);
    // It comes back.
    act(() => native.chromeListener!({ payload: chrome() }));
    expect(root.classList.contains("window-opaque")).toBe(false);
  });

  it("stays opaque on a window built without a compositor, even with the setting on", async () => {
    native.getWindowChrome.mockResolvedValue(
      chrome({ builtTransparent: false, compositing: false, transparent: false }),
    );
    native.getAppSettings.mockResolvedValue({ windowTransparency: true });
    installWindowChrome();
    await flush();
    expect(root.classList.contains("window-opaque")).toBe(true);
    expect(root.style.getPropertyValue("--window-opacity")).toBe(`${WINDOW_OPACITY_DEFAULT}%`);
  });

  it("lets a change event win over an older first answer still in flight", async () => {
    let answer: (value: WindowChrome) => void = () => {};
    native.getWindowChrome.mockReturnValue(new Promise<WindowChrome>((resolve) => (answer = resolve)));
    native.getAppSettings.mockResolvedValue({ windowTransparency: true });
    installWindowChrome();
    // The compositor stops before the first answer is processed.
    act(() => native.chromeListener!({ payload: chrome({ compositing: false, transparent: false }) }));
    answer(chrome());
    await flush();
    expect(root.classList.contains("window-opaque")).toBe(true);
  });

  it("keeps the default (opaque) when the backend cannot answer, and says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    native.getWindowChrome.mockRejectedValue(new Error("no state"));
    native.getAppSettings.mockRejectedValue(new Error("no settings"));
    installWindowChrome();
    await flush();
    expect(root.classList.contains("linux-chrome")).toBe(true);
    expect(root.classList.contains("window-opaque")).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("WindowControls on Linux", () => {
  let container: HTMLDivElement;
  let reactRoot: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    reactRoot = createRoot(container);
  });

  afterEach(() => {
    act(() => reactRoot.unmount());
    container.remove();
  });

  const labels = () =>
    Array.from(container.querySelectorAll("button")).map((button) => button.getAttribute("aria-label"));

  it("renders each side's buttons in the desktop's order", async () => {
    setWindowChromeSnapshotForTests(chrome({ buttonLayout: "close,minimize:maximize" }));
    await act(async () => {
      reactRoot.render(
        <>
          <WindowControls side="left" />
          <WindowControls side="right" />
        </>,
      );
    });
    expect(labels()).toEqual([i18n.t("common.close"), i18n.t("common.minimize"), i18n.t("common.maximize")]);
  });

  it("renders nothing on a side with no buttons (GNOME's appmenu:close)", async () => {
    setWindowChromeSnapshotForTests(chrome({ buttonLayout: "appmenu:close" }));
    await act(async () => {
      reactRoot.render(<WindowControls side="left" />);
    });
    expect(container.innerHTML).toBe("");
    await act(async () => {
      reactRoot.render(<WindowControls side="right" />);
    });
    expect(labels()).toEqual([i18n.t("common.close")]);
  });

  it("moves the buttons when the desktop layout changes while running", async () => {
    setWindowChromeSnapshotForTests(chrome({ buttonLayout: ":minimize,maximize,close" }));
    await act(async () => {
      reactRoot.render(<WindowControls side="right" />);
    });
    expect(labels()).toHaveLength(3);
    act(() => setWindowChromeSnapshotForTests(chrome({ buttonLayout: "close,minimize,maximize:" })));
    expect(labels()).toEqual([]);
  });

  it("uses the default right-side order when the desktop gives no layout", async () => {
    setWindowChromeSnapshotForTests(chrome({ buttonLayout: null }));
    await act(async () => {
      reactRoot.render(<WindowControls side="right" />);
    });
    expect(labels()).toEqual([i18n.t("common.minimize"), i18n.t("common.maximize"), i18n.t("common.close")]);
  });
});
