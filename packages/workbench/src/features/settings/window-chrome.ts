import { useSyncExternalStore } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { ipc, type AppSettings, type WindowChrome } from "@thock/ipc";
import { IS_LINUX, isWeb } from "@thock/ipc/platform";
import { listen } from "@thock/ipc/transport";

/**
 * Linux window chrome (issue #79). The window is undecorated and Thock draws
 * its own title bar (lib.rs, window-controls.tsx). Classes on <html>:
 *
 * - `linux-chrome`: always on the Linux desktop app.
 * - `window-opaque`: the page must not be see-through, because the user
 *   turned transparency off, or the native window was built opaque (no
 *   compositor at startup), or the compositor went away since. Square
 *   corners, opaque frame.
 * - `window-maximized`: square, borderless.
 *
 * and `--window-opacity` (a percentage) for the translucent frame.
 *
 * Windows and macOS keep an opaque window; none of this runs there.
 */

/** Emitted by the backend (window_chrome::CHANGED_EVENT) with a new
 *  WindowChrome when the compositor or the button layout changes. */
export const WINDOW_CHROME_CHANGED_EVENT = "window-chrome://changed";

/** Same bounds as thock-settings (WINDOW_OPACITY_MIN/MAX/DEFAULT). */
export const WINDOW_OPACITY_MIN = 60;
export const WINDOW_OPACITY_MAX = 100;
export const WINDOW_OPACITY_DEFAULT = 84;
/** Levels offered in Settings; the saved value may be any integer in range. */
export const WINDOW_OPACITY_PRESETS: readonly number[] = [70, 78, 84, 90, 96];

/** Anything stored or typed → an integer percentage in range; garbage → default. */
export function normalizeWindowOpacity(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return WINDOW_OPACITY_DEFAULT;
  return Math.min(WINDOW_OPACITY_MAX, Math.max(WINDOW_OPACITY_MIN, Math.round(value)));
}

/** The setting as saved; absent (never chosen, older backend) means off. */
export function wantsTransparency(settings: Pick<AppSettings, "windowTransparency">): boolean {
  return settings.windowTransparency === true;
}

/** Whether the page paints see-through: the user wants it and the window
 *  really can (built transparent, display still compositing). */
export function paintsTranslucent(wanted: boolean, chrome: WindowChrome | null): boolean {
  // Before the backend answers, keep the look the window was most likely
  // built with; the answer normally lands before the window is shown.
  if (!chrome) return wanted;
  return wanted && chrome.transparent;
}

/** Whether only a restart gives the window the transparency the setting asks
 *  for: the native window is built transparent or not at startup. A missing
 *  compositor is not a reason: a restart would build it opaque again. */
export function restartNeeded(wanted: boolean, chrome: WindowChrome | null): boolean {
  if (!chrome) return false;
  return (wanted && chrome.compositing) !== chrome.builtTransparent;
}

export type WindowButton = "minimize" | "maximize" | "close";
export interface WindowButtonLayout {
  left: WindowButton[];
  right: WindowButton[];
}

/** Thock's order when the desktop says nothing: right side, GNOME style. */
export const DEFAULT_BUTTON_LAYOUT: WindowButtonLayout = {
  left: [],
  right: ["minimize", "maximize", "close"],
};

const BUTTONS: ReadonlySet<string> = new Set<string>(["minimize", "maximize", "close"]);

/**
 * GTK `gtk-decoration-layout` → which buttons go on which side, in order.
 * "left:right", comma separated; names Thock does not draw (appmenu, menu,
 * icon, spacer) are skipped, a repeated button keeps its first place. No
 * colon puts everything on the left, as GTK does. A layout with no button at
 * all (unknown, empty, "appmenu:") falls back to the default: a window must
 * keep a visible way to close it.
 */
export function parseButtonLayout(layout: string | null | undefined): WindowButtonLayout {
  if (typeof layout !== "string") return DEFAULT_BUTTON_LAYOUT;
  const colon = layout.indexOf(":");
  const leftPart = colon === -1 ? layout : layout.slice(0, colon);
  const rightPart = colon === -1 ? "" : layout.slice(colon + 1);
  const seen = new Set<string>();
  const side = (part: string): WindowButton[] =>
    part
      .split(",")
      .map((name) => name.trim())
      .filter((name) => {
        if (!BUTTONS.has(name) || seen.has(name)) return false;
        seen.add(name);
        return true;
      }) as WindowButton[];
  const left = side(leftPart);
  const right = side(rightPart);
  if (left.length === 0 && right.length === 0) return DEFAULT_BUTTON_LAYOUT;
  return { left, right };
}

/** Writes the classes and the variable on `root`. */
export function applyWindowChrome(
  root: HTMLElement,
  state: { translucent: boolean; opacity: number },
): void {
  root.classList.toggle("window-opaque", !state.translucent);
  root.style.setProperty("--window-opacity", `${normalizeWindowOpacity(state.opacity)}%`);
}

// ---- Shared state: the native snapshot plus the user's preference --------

interface ChromeState {
  chrome: WindowChrome | null;
  wanted: boolean;
  opacity: number;
}

let state: ChromeState = { chrome: null, wanted: false, opacity: WINDOW_OPACITY_DEFAULT };
const listeners = new Set<() => void>();

function setState(patch: Partial<ChromeState>) {
  state = { ...state, ...patch };
  if (typeof document !== "undefined" && document.documentElement.classList.contains("linux-chrome")) {
    applyWindowChrome(document.documentElement, {
      translucent: paintsTranslucent(state.wanted, state.chrome),
      opacity: state.opacity,
    });
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getState = () => state;

/** Native snapshot plus preference, for the settings rows and the buttons. */
export function useWindowChrome(): ChromeState {
  return useSyncExternalStore(subscribe, getState, getState);
}

/** Button sides and order for the Linux title bar. */
export function useWindowButtonLayout(): WindowButtonLayout {
  const { chrome } = useWindowChrome();
  return parseButtonLayout(chrome?.buttonLayout);
}

/** Settings → Window transparency: show the change at once. Turning
 *  transparency off goes opaque immediately; turning it on shows only once
 *  the window is transparent (after a restart if it was built opaque). */
export function setWindowChromePreference(patch: { wanted?: boolean; opacity?: number }) {
  setState({
    ...(patch.wanted === undefined ? {} : { wanted: patch.wanted }),
    ...(patch.opacity === undefined ? {} : { opacity: normalizeWindowOpacity(patch.opacity) }),
  });
}

/** Test seam: reset the module state. */
export function resetWindowChromeForTests() {
  state = { chrome: null, wanted: false, opacity: WINDOW_OPACITY_DEFAULT };
}

/** Test seam: feed a native snapshot as if the backend had sent it. */
export function setWindowChromeSnapshotForTests(chrome: WindowChrome | null) {
  setState({ chrome });
}

/**
 * Called once at startup (main.tsx). Linux desktop only: marks <html>, reads
 * the native snapshot and the saved preference, follows maximize and the
 * backend's change event (compositor or button layout changed). The
 * subscriptions live as long as the page.
 */
export function installWindowChrome() {
  if (!IS_LINUX || isWeb) return;
  const root = document.documentElement;
  root.classList.add("linux-chrome");
  setState({});
  try {
    const win = getCurrentWindow();
    const sync = () => {
      win
        .isMaximized()
        .then((max) => root.classList.toggle("window-maximized", max))
        .catch(() => {});
    };
    sync();
    void win.onResized(sync);
  } catch {
    // No window API (tests): keep the plain look.
  }
  // Subscribe before asking: a change that lands while the first answer is
  // in flight must win over that (older) answer.
  let changed = false;
  void listen<WindowChrome>(WINDOW_CHROME_CHANGED_EVENT, (event) => {
    changed = true;
    setState({ chrome: event.payload });
  }).catch((error) => console.warn("[window] chrome change events unavailable:", error));
  ipc
    .getWindowChrome()
    .then((chrome) => {
      if (!changed) setState({ chrome });
    })
    .catch((error) => console.warn("[window] chrome state unavailable, keeping defaults:", error));
  ipc
    .getAppSettings()
    .then((settings) =>
      setState({
        wanted: wantsTransparency(settings),
        opacity: normalizeWindowOpacity(settings.windowOpacity),
      }),
    )
    .catch((error) => console.warn("[window] settings unavailable, keeping default transparency:", error));
}
