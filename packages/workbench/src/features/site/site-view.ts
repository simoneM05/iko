import { ipc, type SiteViewArea } from "@thock/ipc";

/** The page of the web in the Browser panel (site_view.rs). One at a time: each
 *  call waits for the one before it, so a page that closes never takes the next
 *  one with it. */
let last: Promise<unknown> = Promise.resolve();
let views = 0;

function next(call: () => Promise<void>): Promise<void> {
  const done = last.then(call);
  last = done.catch(() => {});
  return done;
}

export interface SiteView {
  /** Its number, in every news it sends (`listenSiteView`). */
  id: number;
  /** Rejects when the page cannot be shown here. */
  opened: Promise<void>;
  place: (area: SiteViewArea | null, inFront?: SiteViewArea[]) => void;
  go: (step: "back" | "reload") => void;
  close: () => void;
}

const failed = (what: string) => (error: unknown) => console.error(`[site-view] ${what}`, error);

export function openSiteView(url: string): SiteView {
  const id = ++views;
  return {
    id,
    opened: next(() => ipc.siteViewOpen(id, url)),
    place: (area, inFront = []) => void next(() => ipc.siteViewPlace(area, inFront)).catch(failed("place")),
    go: (step) => void next(() => ipc.siteViewGo(step)).catch(failed(step)),
    close: () => void next(() => ipc.siteViewClose()).catch(failed("close")),
  };
}
