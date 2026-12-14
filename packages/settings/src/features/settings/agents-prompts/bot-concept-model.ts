/**
 * List and copy of the "Coming soon" sections.
 *
 * Non-component data for `bot-concept-diagram.tsx`, kept in its own module so
 * the diagram file exports only components (Fast Refresh). The tab list is
 * also the "not built yet" list; the copy is shared with the tab labels, so
 * the same thing is never written twice.
 */

/** Sections the concept diagram can draw: also the list of "not finished
 *  yet" tabs. Copy and tab labels share one source
 *  so the same thing isn't written twice. Memory has shipped (the real panel
 *  is in memory-section.tsx) and no longer
 *  belongs here. */
export const PLANNED_TABS = ["runtime", "routines", "collab"] as const;
export type PlannedTabId = (typeof PLANNED_TABS)[number];

/** Whether this tab is one of the four "Coming soon" sections. */
export function isPlannedTab(id: string): id is PlannedTabId {
  return (PLANNED_TABS as readonly string[]).includes(id);
}

/** Copy for tabs and section titles (the tab label is itself the section
 *  title). */
export const PLANNED_TAB_COPY: Record<
  PlannedTabId,
  { titleKey: string; descKey: string }
> = {
  runtime: { titleKey: "settings.botTabRuntime", descKey: "settings.botRuntimeDesc" },
  routines: { titleKey: "settings.botTabRoutines", descKey: "settings.botRoutinesDesc" },
  collab: { titleKey: "settings.botTabCollab", descKey: "settings.botCollabDesc" },
};
