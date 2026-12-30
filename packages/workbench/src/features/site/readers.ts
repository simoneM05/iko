import { ipc } from "@thock/ipc";
import { create } from "zustand";

/** What the user said of a site an agent wants to read or use; "asked": nothing yet. */
export type ReadConsent = "asked" | "allowed" | "denied";
/** The answers of each project, by the origin of the site. */
type Answers = Record<string, Record<string, ReadConsent>>;

export const PAGE_ACTIONS = ["elements", "click", "type", "press", "scroll", "wait"] as const;
export type PageAction = (typeof PAGE_ACTIONS)[number];

/** The last thing an agent did in a page of a project, and when. */
export interface Acting {
  action: PageAction;
  site: string;
  at: number;
}

interface ReadersStore {
  /** Who may be read. Kept until the app closes and never written to disk: a
   *  site is allowed for the work at hand. */
  byProject: Answers;
  /** Where agents may also click and write: a yes of its own. */
  uses: Answers;
  acting: Record<string, Acting | undefined>;
  /** The projects where the user stopped the agents, until they let them go on. */
  stopped: Record<string, true | undefined>;
  /** An agent wants to read `origin`: what the user said, asking them the first
   *  time. A no stays a no, or an agent could insist. */
  ask: (project: string, origin: string) => ReadConsent;
  /** The same for using it; a site that may not be read is not used either. */
  askUse: (project: string, origin: string) => ReadConsent;
  answer: (project: string, origin: string, allowed: boolean) => void;
  answerUse: (project: string, origin: string, allowed: boolean) => void;
  act: (project: string, site: string, action: PageAction) => void;
  /** Nothing has been done for a while. */
  rest: (project: string) => void;
  stop: (project: string) => void;
  goOn: (project: string) => void;
  /** Agents no longer read pages at all: no question is left to answer. */
  forget: () => void;
  forgetUses: () => void;
}

export const consentOf = (state: Pick<ReadersStore, "byProject">, project: string, origin: string): ReadConsent | null =>
  state.byProject[project]?.[origin] ?? null;
export const useConsentOf = (state: Pick<ReadersStore, "uses">, project: string, origin: string): ReadConsent | null =>
  state.uses[project]?.[origin] ?? null;

const put = (all: Answers, project: string, origin: string, consent: ReadConsent): Answers => ({
  ...all,
  [project]: { ...all[project], [origin]: consent },
});

/** What an agent is doing in a page ends now; the store refuses the rest. */
const stopNow = () => void ipc.stopSiteAct();
const usesAny = (all: Answers) => Object.values(all).some((sites) => Object.values(sites).includes("allowed"));

export const useReaders = create<ReadersStore>((set, get) => ({
  byProject: {},
  uses: {},
  acting: {},
  stopped: {},
  ask: (project, origin) => {
    const said = consentOf(get(), project, origin);
    if (!said) set((s) => ({ byProject: put(s.byProject, project, origin, "asked") }));
    return said ?? "asked";
  },
  askUse: (project, origin) => {
    if (consentOf(get(), project, origin) === "denied") return "denied";
    const said = useConsentOf(get(), project, origin);
    if (!said) set((s) => ({ uses: put(s.uses, project, origin, "asked") }));
    return said ?? "asked";
  },
  answer: (project, origin, allowed) => {
    if (!allowed && useConsentOf(get(), project, origin) === "allowed") stopNow();
    set((s) => ({
      byProject: put(s.byProject, project, origin, allowed ? "allowed" : "denied"),
      // Reading it again one day must not bring the using back by itself.
      ...(!allowed && useConsentOf(s, project, origin) && { uses: put(s.uses, project, origin, "denied") }),
    }));
  },
  // Every action tells what changed on the page: using is reading too.
  answerUse: (project, origin, allowed) => {
    if (!allowed && useConsentOf(get(), project, origin) === "allowed") stopNow();
    set((s) => ({
      uses: put(s.uses, project, origin, allowed ? "allowed" : "denied"),
      ...(allowed && { byProject: put(s.byProject, project, origin, "allowed") }),
    }));
  },
  act: (project, site, action) => set((s) => ({ acting: { ...s.acting, [project]: { site, action, at: Date.now() } } })),
  rest: (project) => set((s) => ({ acting: { ...s.acting, [project]: undefined } })),
  stop: (project) => {
    stopNow();
    set((s) => ({ stopped: { ...s.stopped, [project]: true }, acting: {} }));
  },
  goOn: (project) => set((s) => ({ stopped: { ...s.stopped, [project]: undefined } })),
  forget: () => {
    get().forgetUses();
    set({ byProject: {} });
  },
  forgetUses: () => {
    if (usesAny(get().uses)) stopNow();
    set({ uses: {}, acting: {}, stopped: {} });
  },
}));

/** The view that draws each tab (site_view.rs), by the number of the tab: the
 *  one to read. A tab nobody looked at yet has none. */
const views = new Map<number, number>();
export const viewOfTab = (tab: number): number | null => views.get(tab) ?? null;
export function setViewOfTab(tab: number, view: number | null) {
  if (view === null) views.delete(tab);
  else views.set(tab, view);
}
