import { useCallback, useState } from "react";

export type PaneId = "changes" | "terminal" | "files";

const SIDEBAR_KEY = "thock.shell.sidebarCollapsed";
const PANE_KEY = "thock.shell.lastPane";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage disabled: the layout still works for this session.
  }
}

/**
 * Shell layout: sidebar collapsed or not (remembered), and which right pane is
 * open. The pane always starts closed (shell-e-tastiera.md §1); only the last
 * pane used is remembered, so the toggle reopens it.
 */
export function useShellLayout() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => read(SIDEBAR_KEY) === "1");
  const [pane, setPane] = useState<PaneId | null>(null);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      write(SIDEBAR_KEY, prev ? "0" : "1");
      return !prev;
    });
  }, []);

  const togglePane = useCallback((id?: PaneId) => {
    setPane((prev) => {
      const target = id ?? ((read(PANE_KEY) as PaneId | null) ?? "changes");
      if (prev === target) return null;
      write(PANE_KEY, target);
      return target;
    });
  }, []);

  const openPane = useCallback((id: PaneId) => {
    write(PANE_KEY, id);
    setPane(id);
  }, []);

  const closePane = useCallback(() => setPane(null), []);

  return { sidebarCollapsed, toggleSidebar, pane, togglePane, openPane, closePane };
}

/** Which UI the app mounts. On this branch the new shell is the default;
 *  `localStorage["thock.ui"] = "classic"` brings the old page back. */
export function readUiMode(): "new" | "classic" {
  return read("thock.ui") === "classic" ? "classic" : "new";
}
export function setUiMode(mode: "new" | "classic") {
  write("thock.ui", mode);
  window.location.reload();
}
