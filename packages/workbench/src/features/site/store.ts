import { create } from "zustand";
import { sessionKey, workbenchSession } from "../../session";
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
}

export interface SiteTabs {
  /** Stays the same when the chat takes its id, so its pages do not load again. */
  id: number;
  /** Whether this chat has the panel open. */
  open: boolean;
  list: SiteTab[];
  /** The tab on screen; null with no tabs. */
  active: number | null;
}

interface SitesStore {
  /** The panel of each chat, by session key, until the app closes. */
  byChat: Record<string, SiteTabs>;
  /** The chat whose panel the window has now; null without one. */
  chat: string | null;
  /** Bumped when something asks for the panel; the shell brings it in front. */
  requests: number;
  /** The chat whose site is on screen. */
  shown: string | null;
  /** Show a site of this computer in the panel, or a page of the web where the
   *  panel can (web-page.ts), in the tab that has it or in one of its own;
   *  false when it is neither. */
  open: (address: string, chat?: string) => boolean;
  /** The same in the tab on screen: what the address field asks for. */
  go: (address: string, chat: string) => boolean;
  /** A link of a page; `front` false leaves the tab on screen where it is. */
  openTab: (address: string, chat: string, front: boolean) => void;
  newTab: (chat: string) => void;
  select: (id: number, chat: string) => void;
  close: (id: number, chat: string) => void;
  reload: (id: number, chat: string) => void;
  /** A page went to another address by itself (a link, a redirect), or took a name. */
  moved: (id: number, page: { url: string; title: string }, chat: string) => void;
  setShown: (chat: string | null) => void;
  setOpen: (chat: string, open: boolean) => void;
  /** Another chat takes the place of this one (it got its id, `/clear`): the
   *  panel stays where it is. */
  moveChat: (from: string, to: string) => void;
}

const NONE: SiteTabs = { id: 0, open: false, list: [], active: null };
let ids = 0;

const activeChat = () => {
  const { active } = workbenchSession();
  return active ? sessionKey(active.engine, active.sessionId, active.workspacePath) : undefined;
};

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
export const tabsOf = (state: Pick<SitesStore, "byChat">, chat: string): SiteTabs => state.byChat[chat] ?? NONE;

/** The sites under construction and the pages of the web beside the
 *  conversation, one for each tab. They are loaded only while their panel is
 *  open, and only after someone asked for that address. */
export const useSites = create<SitesStore>((set) => {
  const update = (chat: string, next: (tabs: SiteTabs) => SiteTabs) =>
    set((s) => {
      const tabs = tabsOf(s, chat);
      const changed = next(tabs);
      return changed === tabs ? s : { byChat: { ...s.byChat, [chat]: changed.id === 0 ? { ...changed, id: ++ids } : changed } };
    });
  return {
    byChat: {},
    chat: null,
    requests: 0,
    shown: null,
    open: (address, chat = activeChat()) => {
      const url = shownHere(address);
      if (!url || !chat) return false;
      update(chat, (tabs) => {
        // A tab nobody wrote in yet is as good as a new one.
        const at = tabs.list.find((tab) => tab.url === url || tab.asked === url) ?? tabs.list.find((tab) => tab.url === null);
        return { ...(at ? { ...change(tabs, at.id, (tab) => load(tab, url)), active: at.id } : show(tabs, tabFor(url))), open: true };
      });
      set((s) => ({ requests: s.requests + 1 }));
      return true;
    },
    go: (address, chat) => {
      const url = shownHere(address);
      if (!url) return false;
      update(chat, (tabs) => (activeTab(tabs) ? change(tabs, tabs.active!, (tab) => load(tab, url)) : show(tabs, tabFor(url))));
      return true;
    },
    openTab: (address, chat, front) => {
      const url = shownHere(address);
      if (!url) return;
      update(chat, (tabs) => {
        // Beside the page it comes from, not after all the others.
        const at = tabs.list.findIndex((tab) => tab.id === tabs.active) + 1;
        const tab = tabFor(url);
        const list = at === 0 ? [...tabs.list, tab] : [...tabs.list.slice(0, at), tab, ...tabs.list.slice(at)];
        return { ...tabs, list, active: front ? tab.id : tabs.active };
      });
    },
    newTab: (chat) =>
      update(chat, (tabs) => {
        const empty = tabs.list.find((tab) => tab.url === null);
        return empty ? { ...tabs, active: empty.id } : show(tabs, tabFor(null));
      }),
    select: (id, chat) => update(chat, (tabs) => (tabs.active === id ? tabs : { ...tabs, active: id })),
    close: (id, chat) =>
      update(chat, (tabs) => {
        const at = tabs.list.findIndex((tab) => tab.id === id);
        if (at < 0) return tabs;
        const list = tabs.list.filter((tab) => tab.id !== id);
        return { ...tabs, list, active: tabs.active === id ? ((list[at] ?? list[at - 1])?.id ?? null) : tabs.active };
      }),
    reload: (id, chat) => update(chat, (tabs) => change(tabs, id, (tab) => ({ ...tab, loads: tab.loads + 1 }))),
    moved: (id, { url, title }, chat) => {
      // Its own name, for one already in the list of the published pages.
      if (title && isClaudeArtifact(url) && usePublished.getState().list.some((item) => url.startsWith(item.url) && !item.title)) {
        usePublished.getState().remember([{ url, title }]);
      }
      update(chat, (tabs) => {
        const tab = tabs.list.find((item) => item.id === id);
        return !tab || (tab.url === url && tab.title === title) ? tabs : change(tabs, id, (item) => ({ ...item, url, title }));
      });
    },
    setShown: (shown) => set({ shown }),
    setOpen: (chat, open) => update(chat, (tabs) => (tabs.open === open ? tabs : { ...tabs, open })),
    moveChat: (from, to) =>
      set((s) => {
        const { [from]: moving, ...others } = s.byChat;
        // One with pages of its own keeps them.
        if (from === to || !moving || tabsOf(s, to).list.length > 0) return s;
        return { byChat: { ...others, [to]: moving }, chat: s.chat === from ? to : s.chat, shown: s.shown === from ? to : s.shown };
      }),
  };
});
