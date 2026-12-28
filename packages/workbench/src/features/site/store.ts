import { create } from "zustand";
import { workbenchSession } from "../../session";
import { localSite } from "./local-site";
import { webPage, webPagesOpenHere } from "./web-page";

export interface SiteTab {
  id: number;
  /** null: a new tab, nothing was asked for yet. */
  url: string | null;
  /** What was asked for; the page may have moved on since. */
  asked: string | null;
  /** What the page calls itself, when it says. */
  title: string;
  /** Bumped to load it afresh. */
  loads: number;
}

export interface SiteTabs {
  list: SiteTab[];
  /** The tab on screen; null with no tabs. */
  active: number | null;
}

interface SitesStore {
  /** The tabs of each project, until the app closes. */
  byWorkspace: Record<string, SiteTabs>;
  /** Bumped when something asks for the panel; the shell opens it. */
  requests: number;
  /** The project whose site is on screen. */
  shown: string | null;
  /** Show a site of this computer in the panel, or a page of the web where the
   *  panel can (web-page.ts), in the tab that has it or in one of its own;
   *  false when it is neither. */
  open: (address: string, workspace?: string) => boolean;
  /** The same in the tab on screen: what the address field asks for. */
  go: (address: string, workspace: string) => boolean;
  /** A link of a page; `front` false leaves the tab on screen where it is. */
  openTab: (address: string, workspace: string, front: boolean) => void;
  newTab: (workspace: string) => void;
  select: (id: number, workspace: string) => void;
  close: (id: number, workspace: string) => void;
  reload: (id: number, workspace: string) => void;
  /** A page went to another address by itself (a link, a redirect), or took a name. */
  moved: (id: number, page: { url: string; title: string }, workspace: string) => void;
  setShown: (workspace: string | null) => void;
}

const NONE: SiteTabs = { list: [], active: null };
let ids = 0;

/** An address the panel can show, or null. */
const shownHere = (address: string) => localSite(address) ?? (webPagesOpenHere() ? webPage(address) : null);

const tabFor = (url: string | null): SiteTab => ({ id: ++ids, url, asked: url, title: "", loads: 0 });
const load = (tab: SiteTab, url: string): SiteTab => ({ ...tab, url, asked: url, title: "", loads: tab.loads + 1 });
const change = (tabs: SiteTabs, id: number, next: (tab: SiteTab) => SiteTab): SiteTabs => ({
  ...tabs,
  list: tabs.list.map((tab) => (tab.id === id ? next(tab) : tab)),
});
const show = (tabs: SiteTabs, tab: SiteTab): SiteTabs => ({ list: [...tabs.list, tab], active: tab.id });

export const activeTab = ({ list, active }: SiteTabs): SiteTab | null => list.find((tab) => tab.id === active) ?? null;
export const tabsOf = (state: Pick<SitesStore, "byWorkspace">, workspace: string): SiteTabs => state.byWorkspace[workspace] ?? NONE;

/** The sites under construction and the pages of the web beside the
 *  conversation, one for each tab. They are loaded only while their panel is
 *  open, and only after someone asked for that address. */
export const useSites = create<SitesStore>((set) => {
  const update = (workspace: string, next: (tabs: SiteTabs) => SiteTabs) =>
    set((s) => {
      const tabs = tabsOf(s, workspace);
      const changed = next(tabs);
      return changed === tabs ? s : { byWorkspace: { ...s.byWorkspace, [workspace]: changed } };
    });
  return {
    byWorkspace: {},
    requests: 0,
    shown: null,
    open: (address, workspace = workbenchSession().active?.workspacePath) => {
      const url = shownHere(address);
      if (!url || !workspace) return false;
      update(workspace, (tabs) => {
        // A tab nobody wrote in yet is as good as a new one.
        const at = tabs.list.find((tab) => tab.url === url || tab.asked === url) ?? tabs.list.find((tab) => tab.url === null);
        return at ? { ...change(tabs, at.id, (tab) => load(tab, url)), active: at.id } : show(tabs, tabFor(url));
      });
      set((s) => ({ requests: s.requests + 1 }));
      return true;
    },
    go: (address, workspace) => {
      const url = shownHere(address);
      if (!url) return false;
      update(workspace, (tabs) => (activeTab(tabs) ? change(tabs, tabs.active!, (tab) => load(tab, url)) : show(tabs, tabFor(url))));
      return true;
    },
    openTab: (address, workspace, front) => {
      const url = shownHere(address);
      if (!url) return;
      update(workspace, (tabs) => {
        // Beside the page it comes from, not after all the others.
        const at = tabs.list.findIndex((tab) => tab.id === tabs.active) + 1;
        const tab = tabFor(url);
        const list = at === 0 ? [...tabs.list, tab] : [...tabs.list.slice(0, at), tab, ...tabs.list.slice(at)];
        return { list, active: front ? tab.id : tabs.active };
      });
    },
    newTab: (workspace) =>
      update(workspace, (tabs) => {
        const empty = tabs.list.find((tab) => tab.url === null);
        return empty ? { ...tabs, active: empty.id } : show(tabs, tabFor(null));
      }),
    select: (id, workspace) => update(workspace, (tabs) => (tabs.active === id ? tabs : { ...tabs, active: id })),
    close: (id, workspace) =>
      update(workspace, (tabs) => {
        const at = tabs.list.findIndex((tab) => tab.id === id);
        if (at < 0) return tabs;
        const list = tabs.list.filter((tab) => tab.id !== id);
        return { list, active: tabs.active === id ? ((list[at] ?? list[at - 1])?.id ?? null) : tabs.active };
      }),
    reload: (id, workspace) => update(workspace, (tabs) => change(tabs, id, (tab) => ({ ...tab, loads: tab.loads + 1 }))),
    moved: (id, { url, title }, workspace) =>
      update(workspace, (tabs) => {
        const tab = tabs.list.find((item) => item.id === id);
        return !tab || (tab.url === url && tab.title === title) ? tabs : change(tabs, id, (item) => ({ ...item, url, title }));
      }),
    setShown: (shown) => set({ shown }),
  };
});
