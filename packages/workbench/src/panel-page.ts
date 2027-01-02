import { create } from "zustand";

/** The pages of the left panel that something else in the app can ask for. */
export type PanelPageId = "skills" | "mcp" | "tasks" | "tracker" | "git" | "artifacts";

interface PanelPageState {
  page: PanelPageId | null;
  /** Counts every request, so the shell reacts also to the same page twice. */
  requests: number;
  /** Engine the MCP page opens on; the page takes it and clears it. */
  engine: string | null;
}

/** What was asked for last. The shell owns what the panel shows: it follows
 *  `requests`, this is not the page on screen. */
export const usePanelPage = create<PanelPageState>(() => ({ page: null, requests: 0, engine: null }));

/** Shows a page of the left panel. Settings cover the panel: they close. */
export function openPanelPage(page: PanelPageId, engine: string | null = null): void {
  usePanelPage.setState((state) => ({ page, engine, requests: state.requests + 1 }));
  if (window.location.hash.startsWith("#/settings")) window.location.hash = "#/";
}
