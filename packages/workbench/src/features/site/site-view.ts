import { ipc, type SiteViewArea } from "@thock/ipc";

/** The pages of the web in the Browser panel (site_view.rs), one for each tab.
 *  Each call waits for the one before it, so a page is never given a place
 *  before it is open. */
let last: Promise<unknown> = Promise.resolve();
let views = 0;

function next(call: () => Promise<void>): Promise<void> {
  const done = last.then(call);
  last = done.catch(() => {});
  return done;
}

/** What a page is told; "mute" while it is out of sight. */
export type SiteStep = Parameters<typeof ipc.siteViewGo>[1];

export interface SiteView {
  /** Its number, in every news it sends (`listenSiteView`). */
  id: number;
  /** Rejects when the page cannot be shown here. */
  opened: Promise<void>;
  place: (area: SiteViewArea | null, inFront?: SiteViewArea[]) => void;
  go: (step: SiteStep) => void;
  close: () => void;
}

const failed = (what: string) => (error: unknown) => console.error(`[site-view] ${what}`, error);

/** Starts the engine while a page is about to be asked for; false lets it go. */
export const warmSiteView = (on: boolean) => void next(() => ipc.siteViewWarm(on)).catch(failed("warm"));

/** Loads again the page that view is on. */
export const reloadSiteView = (id: number) => void next(() => ipc.siteViewGo(id, "reload")).catch(failed("reload"));

export function openSiteView(url: string): SiteView {
  const id = ++views;
  return {
    id,
    opened: next(() => ipc.siteViewOpen(id, url)),
    place: (area, inFront = []) => void next(() => ipc.siteViewPlace(id, area, inFront)).catch(failed("place")),
    go: (step) => void next(() => ipc.siteViewGo(id, step)).catch(failed(step)),
    close: () => void next(() => ipc.siteViewClose(id)).catch(failed("close")),
  };
}
