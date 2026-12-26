import { create } from "zustand";
import { workbenchSession } from "../../session";
import { localSite } from "./local-site";

interface SitesStore {
  /** The site shown for each project, until the app closes. */
  byWorkspace: Record<string, string>;
  /** Bumped when something asks for the panel; the shell opens it. */
  requests: number;
  /** The project whose site is on screen. */
  shown: string | null;
  /** Show a site of this computer in the panel; false when it is not one. */
  open: (address: string, workspace?: string) => boolean;
  setShown: (workspace: string | null) => void;
}

/** The site under construction, beside the conversation. It is loaded only
 *  while its panel is open, and only after someone asked for that address. */
export const useSites = create<SitesStore>((set) => ({
  byWorkspace: {},
  requests: 0,
  shown: null,
  open: (address, workspace = workbenchSession().active?.workspacePath) => {
    const url = localSite(address);
    if (!url || !workspace) return false;
    set((s) => ({ byWorkspace: { ...s.byWorkspace, [workspace]: url }, requests: s.requests + 1 }));
    return true;
  },
  setShown: (shown) => set({ shown }),
}));
