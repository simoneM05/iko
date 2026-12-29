import { create } from "zustand";
import { workbenchSession } from "../../session";
import { localSite } from "./local-site";
import { usePublished } from "./published";
import { isClaudeArtifact, webPage, webPagesOpenHere } from "./web-page";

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
  /** Another conversation or project opened it, and nobody looked at it yet. */
  unseen?: boolean;
}

export interface SiteTabs {
  /** Whether this project has the panel open. */
  open: boolean;
  list: SiteTab[];
  /** The tab on screen; null with no tabs. */
  active: number | null;
}

interface SitesStore {
  /** The panel of each project, by its folder, until the app closes: all its
   *  chats share it. A worktree is a folder of its own, with its own. */
  byProject: Record<string, SiteTabs>;
  /** The project whose panel the window has now; null without one. */
  project: string | null;
  /** Bumped when something asks for the panel; the shell brings it in front. */
  requests: number;
  /** The project whose site is on screen. */
  shown: string | null;
  /** Show a site of this computer in the panel, or a page of the web where the
   *  panel can (web-page.ts), in the tab that has it or in one of its own;
   *  false when it is neither. */
  open: (address: string, project?: string) => boolean;
  /** The same in the tab on screen: what the address field asks for. */
  go: (address: string, project: string) => boolean;
  /** A link of a page; `front` false leaves the tab on screen where it is. */
  openTab: (address: string, project: string, front: boolean) => void;
  /** Asked for by another conversation or project: a tab marked as new, which
   *  changes nothing of what is being looked at. "shown" when the user already
   *  has that page on screen, null when the panel cannot show the address. */
  openBehind: (address: string, project: string) => "new" | "shown" | null;
  /** The tab on screen is not news any more. */
  look: (id: number, project: string) => void;
  newTab: (project: string) => void;
  select: (id: number, project: string) => void;
  close: (id: number, project: string) => void;
  reload: (id: number, project: string) => void;
  /** A page went to another address by itself (a link, a redirect), or took a name. */
  moved: (id: number, page: { url: string; title: string }, project: string) => void;
  setShown: (project: string | null) => void;
  setOpen: (project: string, open: boolean) => void;
}

const NONE: SiteTabs = { open: false, list: [], active: null };
let ids = 0;

const activeProject = () => workbenchSession().active?.workspacePath;

/** An address the panel can show, or null. */
const shownHere = (address: string) => localSite(address) ?? (webPagesOpenHere() ? webPage(address) : null);

const tabFor = (url: string | null): SiteTab => ({ id: ++ids, url, asked: url, title: "", loads: 0 });
const load = (tab: SiteTab, url: string): SiteTab => ({ ...tab, url, asked: url, title: "", loads: tab.loads + 1 });
const change = (tabs: SiteTabs, id: number, next: (tab: SiteTab) => SiteTab): SiteTabs => ({
  ...tabs,
  list: tabs.list.map((tab) => (tab.id === id ? next(tab) : tab)),
});
const show = (tabs: SiteTabs, tab: SiteTab): SiteTabs => ({ ...tabs, list: [...tabs.list, tab], active: tab.id });

export const activeTab = ({ list, active }: Pick<SiteTabs, "list" | "active">): SiteTab | null => list.find((tab) => tab.id === active) ?? null;
export const tabsOf = (state: Pick<SitesStore, "byProject">, project: string): SiteTabs => state.byProject[project] ?? NONE;

/** Whether a page waits to be looked at. */
export const hasUnseen = (state: Pick<SitesStore, "byProject">, project: string | null): boolean =>
  project !== null && tabsOf(state, project).list.some((tab) => tab.unseen);

/** The sites under construction and the pages of the web beside the
 *  conversation, one for each tab. They are loaded only while their panel is
 *  open, and only after someone asked for that address. */
export const useSites = create<SitesStore>((set, get) => {
  const update = (project: string, next: (tabs: SiteTabs) => SiteTabs) =>
    set((s) => {
      const tabs = tabsOf(s, project);
      const changed = next(tabs);
      return changed === tabs ? s : { byProject: { ...s.byProject, [project]: changed } };
    });
  return {
    byProject: {},
    project: null,
    requests: 0,
    shown: null,
    open: (address, project = activeProject()) => {
      const url = shownHere(address);
      if (!url || !project) return false;
      update(project, (tabs) => {
        // A tab nobody wrote in yet is as good as a new one.
        const at = tabs.list.find((tab) => tab.url === url || tab.asked === url) ?? tabs.list.find((tab) => tab.url === null);
        return { ...(at ? { ...change(tabs, at.id, (tab) => load(tab, url)), active: at.id } : show(tabs, tabFor(url))), open: true };
      });
      set((s) => ({ requests: s.requests + 1 }));
      return true;
    },
    go: (address, project) => {
      const url = shownHere(address);
      if (!url) return false;
      update(project, (tabs) => (activeTab(tabs) ? change(tabs, tabs.active!, (tab) => load(tab, url)) : show(tabs, tabFor(url))));
      return true;
    },
    openTab: (address, project, front) => {
      const url = shownHere(address);
      if (!url) return;
      update(project, (tabs) => {
        // Beside the page it comes from, not after all the others.
        const at = tabs.list.findIndex((tab) => tab.id === tabs.active) + 1;
        const tab = tabFor(url);
        const list = at === 0 ? [...tabs.list, tab] : [...tabs.list.slice(0, at), tab, ...tabs.list.slice(at)];
        return { ...tabs, list, active: front ? tab.id : tabs.active };
      });
    },
    openBehind: (address, project) => {
      const url = shownHere(address);
      if (!url) return null;
      const looking = get().shown === project;
      const tabs = tabsOf(get(), project);
      // One that went elsewhere since is left there: something may be written in it.
      const at = tabs.list.find((tab) => tab.url === url);
      if (at && looking && at.id === tabs.active) return "shown";
      update(project, () => {
        if (at) return change(tabs, at.id, (tab) => ({ ...tab, unseen: true }));
        const tab = { ...tabFor(url), unseen: true };
        // An empty panel being looked at stays empty, with the new tab in its strip.
        return { ...tabs, list: [...tabs.list, tab], active: tabs.active ?? (looking ? null : tab.id) };
      });
      return "new";
    },
    look: (id, project) =>
      update(project, (tabs) =>
        tabs.list.some((tab) => tab.id === id && tab.unseen) ? change(tabs, id, (tab) => ({ ...tab, unseen: false })) : tabs),
    newTab: (project) =>
      update(project, (tabs) => {
        const empty = tabs.list.find((tab) => tab.url === null);
        return empty ? { ...tabs, active: empty.id } : show(tabs, tabFor(null));
      }),
    select: (id, project) => update(project, (tabs) => (tabs.active === id ? tabs : { ...tabs, active: id })),
    close: (id, project) =>
      update(project, (tabs) => {
        const at = tabs.list.findIndex((tab) => tab.id === id);
        if (at < 0) return tabs;
        const list = tabs.list.filter((tab) => tab.id !== id);
        return { ...tabs, list, active: tabs.active === id ? ((list[at] ?? list[at - 1])?.id ?? null) : tabs.active };
      }),
    reload: (id, project) => update(project, (tabs) => change(tabs, id, (tab) => ({ ...tab, loads: tab.loads + 1 }))),
    moved: (id, { url, title }, project) => {
      // Its own name, for one already in the list of the published pages.
      if (title && isClaudeArtifact(url) && usePublished.getState().list.some((item) => url.startsWith(item.url) && !item.title)) {
        usePublished.getState().remember([{ url, title }]);
      }
      update(project, (tabs) => {
        const tab = tabs.list.find((item) => item.id === id);
        return !tab || (tab.url === url && tab.title === title) ? tabs : change(tabs, id, (item) => ({ ...item, url, title }));
      });
    },
    setShown: (shown) => set({ shown }),
    setOpen: (project, open) => update(project, (tabs) => (tabs.open === open ? tabs : { ...tabs, open })),
  };
});
