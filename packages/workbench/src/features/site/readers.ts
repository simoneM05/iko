import { ipc, type SiteAccess } from "@thock/ipc";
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
  /** Who may be read, for the work at hand: kept until the app closes. */
  byProject: Answers;
  /** Where agents may also click and write: a yes of its own. */
  uses: Answers;
  /** What the user allowed for good and in every project, as it is in the
   *  settings. A project's own yes or no comes first. */
  always: Record<string, SiteAccess>;
  acting: Record<string, Acting | undefined>;
  /** The projects where the user stopped the agents, until they let them go on. */
  stopped: Record<string, true | undefined>;
  /** An agent wants to read `origin`: what the user said, asking them the first
   *  time. A no stays a no, or an agent could insist. */
  ask: (project: string, origin: string) => ReadConsent;
  /** The same for using it; a site that may not be read is not used either. */
  askUse: (project: string, origin: string) => ReadConsent;
  /** A no also takes back what was allowed for good. It holds at once; rejects
   *  when it could not be saved, and so ends with the app. */
  answer: (project: string, origin: string, allowed: boolean) => Promise<void>;
  answerUse: (project: string, origin: string, allowed: boolean) => Promise<void>;
  /** Allowed for good. Rejects, with nothing changed, when it cannot be saved. */
  keep: (project: string, origin: string, access: SiteAccess) => Promise<void>;
  /** The sites allowed for good, read when the app starts. */
  known: (always: Record<string, SiteAccess>) => void;
  act: (project: string, site: string, action: PageAction) => void;
  /** Nothing has been done for a while. */
  rest: (project: string) => void;
  stop: (project: string) => void;
  goOn: (project: string) => void;
  /** Agents no longer read pages at all: no question is left to answer. The
   *  switch that was turned off has already changed the settings. */
  forget: () => void;
  forgetUses: () => void;
}

type Said = Pick<ReadersStore, "byProject" | "uses" | "always">;

/** The project's own answer, else the one for every project. */
export const consentOf = ({ byProject, always }: Omit<Said, "uses">, project: string, origin: string): ReadConsent | null =>
  byProject[project]?.[origin] ?? (always[origin] ? "allowed" : null);
export const useConsentOf = ({ uses, always }: Omit<Said, "byProject">, project: string, origin: string): ReadConsent | null =>
  uses[project]?.[origin] ?? (always[origin] === "use" ? "allowed" : null);

const put = (all: Answers, project: string, origin: string, consent: ReadConsent): Answers => ({
  ...all,
  [project]: { ...all[project], [origin]: consent },
});

/** Without the open questions about sites now allowed, and without what
 *  `project` had said of them. */
const answered = (all: Answers, isAllowed: (origin: string) => boolean, project?: string): Answers =>
  Object.fromEntries(
    Object.entries(all).map(([of, sites]) => [
      of,
      Object.fromEntries(Object.entries(sites).filter(([origin, said]) => !isAllowed(origin) || (said !== "asked" && of !== project))),
    ]),
  );

/** What an agent is doing in a page ends now; the store refuses the rest. */
const stopNow = () => void ipc.stopSiteAct();
const usesAny = ({ uses, always }: Said) =>
  Object.values(always).includes("use") || Object.values(uses).some((sites) => Object.values(sites).includes("allowed"));

export const useReaders = create<ReadersStore>((set, get) => {
  /** Taken back, but still in the settings: to try again with the next no. */
  const unsaved = new Set<string>();
  /** What is left of the yes for good to `origin`. */
  const lower = async (origin: string, left: SiteAccess | null) => {
    set((s) => {
      const { [origin]: _, ...always } = s.always;
      return { always: left ? { ...always, [origin]: left } : always };
    });
    unsaved.add(origin);
    await ipc.setAppSite(origin, left);
    unsaved.delete(origin);
  };
  return {
    byProject: {},
    uses: {},
    always: {},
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
    answer: async (project, origin, allowed) => {
      if (!allowed && useConsentOf(get(), project, origin) === "allowed") stopNow();
      set((s) => ({
        byProject: put(s.byProject, project, origin, allowed ? "allowed" : "denied"),
        // Reading it again one day must not bring the using back by itself.
        ...(!allowed && useConsentOf(s, project, origin) && { uses: put(s.uses, project, origin, "denied") }),
      }));
      if (!allowed && (get().always[origin] || unsaved.has(origin))) await lower(origin, null);
    },
    // Every action tells what changed on the page: using is reading too.
    answerUse: async (project, origin, allowed) => {
      if (!allowed && useConsentOf(get(), project, origin) === "allowed") stopNow();
      set((s) => ({
        uses: put(s.uses, project, origin, allowed ? "allowed" : "denied"),
        ...(allowed && { byProject: put(s.byProject, project, origin, "allowed") }),
      }));
      const always = get().always[origin];
      if (!allowed && (always === "use" || unsaved.has(origin))) await lower(origin, always ? "read" : null);
    },
    keep: async (project, origin, access) => {
      await ipc.setAppSite(origin, access);
      const { byProject, uses, always } = get();
      // A no said while it was being saved is the last word.
      if (byProject[project]?.[origin] === "denied" || (access === "use" && uses[project]?.[origin] === "denied")) {
        await ipc.setAppSite(origin, always[origin] ?? null);
        return;
      }
      unsaved.delete(origin);
      set((s) => ({
        always: { ...s.always, [origin]: access },
        byProject: answered(s.byProject, (each) => each === origin, project),
        ...(access === "use" && { uses: answered(s.uses, (each) => each === origin, project) }),
      }));
    },
    known: (always) =>
      set((s) => ({
        always,
        byProject: answered(s.byProject, (origin) => origin in always),
        uses: answered(s.uses, (origin) => always[origin] === "use"),
      })),
    act: (project, site, action) => set((s) => ({ acting: { ...s.acting, [project]: { site, action, at: Date.now() } } })),
    rest: (project) => set((s) => ({ acting: { ...s.acting, [project]: undefined } })),
    stop: (project) => {
      stopNow();
      set((s) => ({ stopped: { ...s.stopped, [project]: true }, acting: {} }));
    },
    goOn: (project) => set((s) => ({ stopped: { ...s.stopped, [project]: undefined } })),
    forget: () => {
      get().forgetUses();
      set({ byProject: {}, always: {} });
    },
    forgetUses: () => {
      if (usesAny(get())) stopNow();
      set((s) => ({ uses: {}, always: Object.fromEntries(Object.keys(s.always).map((origin) => [origin, "read"])), acting: {}, stopped: {} }));
    },
  };
});

/** The view that draws each tab (site_view.rs), by the number of the tab: the
 *  one to read. A tab nobody looked at yet has none. */
const views = new Map<number, number>();
export const viewOfTab = (tab: number): number | null => views.get(tab) ?? null;
export function setViewOfTab(tab: number, view: number | null) {
  if (view === null) views.delete(tab);
  else views.set(tab, view);
}
