import { create } from "zustand";
import { workbenchSession } from "../../session";
import { localSite } from "./local-site";
import { webPage, webPagesOpenHere } from "./web-page";

interface SitesStore {
  /** The site shown for each project, until the app closes. */
  byWorkspace: Record<string, string>;
  /** Bumped when something asks for the panel; the shell opens it. */
  requests: number;
  /** The project whose site is on screen. */
  shown: string | null;
  /** Show a site of this computer in the panel, or a page of the web where the
   *  panel can (web-page.ts); false when it is neither. */
  open: (address: string, workspace?: string) => boolean;
  /** The page on screen went to another address by itself: a link, a redirect. */
  moved: (address: string, workspace: string) => void;
  setShown: (workspace: string | null) => void;
}

/** The site under construction, or a page of the web, beside the conversation. It is loaded only
 *  while its panel is open, and only after someone asked for that address. */
export const useSites = create<SitesStore>((set) => ({
  byWorkspace: {},
  requests: 0,
  shown: null,
  open: (address, workspace = workbenchSession().active?.workspacePath) => {
    const url = localSite(address) ?? (webPagesOpenHere() ? webPage(address) : null);
    if (!url || !workspace) return false;
    set((s) => ({ byWorkspace: { ...s.byWorkspace, [workspace]: url }, requests: s.requests + 1 }));
    return true;
  },
  moved: (address, workspace) =>
    set((s) => (s.byWorkspace[workspace] === address ? s : { byWorkspace: { ...s.byWorkspace, [workspace]: address } })),
  setShown: (shown) => set({ shown }),
}));
