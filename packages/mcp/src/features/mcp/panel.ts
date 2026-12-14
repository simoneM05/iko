/**
 * Open state of the `/mcp` panel. Kept in its own store so the composer (slash picker / submit
 * interception) can open the panel directly, while the panel is mounted on the session tree without going through the composer props chain.
 */
import { create } from "zustand";

interface McpPanelState {
  open: boolean;
  openPanel(): void;
  closePanel(): void;
}

export const useMcpPanel = create<McpPanelState>((set) => ({
  open: false,
  openPanel: () => set({ open: true }),
  closePanel: () => set({ open: false }),
}));
