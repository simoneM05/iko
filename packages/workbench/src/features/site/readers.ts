import { create } from "zustand";

/** What the user said of a site an agent wants to read; "asked": nothing yet. */
export type ReadConsent = "asked" | "allowed" | "denied";

interface ReadersStore {
  /** The answers of each project, by the origin of the site. Kept until the app
   *  closes and never written to disk: a site is allowed for the work at hand. */
  byProject: Record<string, Record<string, ReadConsent>>;
  /** An agent wants to read `origin`: what the user said, asking them the first
   *  time. A no stays a no, or an agent could insist. */
  ask: (project: string, origin: string) => ReadConsent;
  answer: (project: string, origin: string, allowed: boolean) => void;
  /** Agents no longer read pages at all: no question is left to answer. */
  forget: () => void;
}

export const consentOf = (state: Pick<ReadersStore, "byProject">, project: string, origin: string): ReadConsent | null =>
  state.byProject[project]?.[origin] ?? null;

export const useReaders = create<ReadersStore>((set, get) => {
  const keep = (project: string, origin: string, consent: ReadConsent) =>
    set((s) => ({ byProject: { ...s.byProject, [project]: { ...s.byProject[project], [origin]: consent } } }));
  return {
    byProject: {},
    ask: (project, origin) => {
      const said = consentOf(get(), project, origin);
      if (!said) keep(project, origin, "asked");
      return said ?? "asked";
    },
    answer: (project, origin, allowed) => keep(project, origin, allowed ? "allowed" : "denied"),
    forget: () => set({ byProject: {} }),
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
