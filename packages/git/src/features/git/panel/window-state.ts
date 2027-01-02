import { create } from "zustand";
import type { WindowRect } from "./window-rect";

const KEY = "thock.git.window";
/** `rect`: null until the user moves it. `list`: the files are listed beside
 *  the one being read; without it, all their diffs are one after the other. */
interface WindowState {
  rect: WindowRect | null;
  list: boolean;
  /** Closes only when it is asked to: no tool, file or Escape takes its place. */
  pinned: boolean;
  /** What is behind shows through it while the pointer is elsewhere. */
  clear: boolean;
}

function saved(): WindowState {
  try {
    const { rect, list, pinned, clear } = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<WindowState>;
    const whole = rect && [rect.right, rect.top, rect.width, rect.height].every(Number.isFinite);
    return { rect: whole ? rect : null, list: list !== false, pinned: pinned === true, clear: clear === true };
  } catch {
    return { rect: null, list: true, pinned: false, clear: false };
  }
}

export const useWindow = create<WindowState>(saved);

/** Kept for the next time too. */
function keep(next: Partial<WindowState>): void {
  useWindow.setState(next);
  try {
    localStorage.setItem(KEY, JSON.stringify(useWindow.getState()));
  } catch {
    // Private mode or no room: it lasts as long as the app is open.
  }
}
export const placeWindow = (rect: WindowRect | null): void => keep({ rect });
export const togglePinned = (): void => keep({ pinned: !useWindow.getState().pinned });
export const toggleClear = (): void => keep({ clear: !useWindow.getState().clear });
export const toggleList = (): void => keep({ list: !useWindow.getState().list });
