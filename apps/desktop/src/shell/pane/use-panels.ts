import { useMemo } from "react";
import { create } from "zustand";
import { readStoredJson, writeStored } from "@thock/ipc/storage";
import { useSites } from "@thock/workbench/features/site/store";
import type { PaneId } from "../layout-state";
import { fit, fitWidth, spawn, WIDTHS, type Kept, type Rect } from "./panel-places";

const KEY = "thock.shell.panels";

/** A site or a page is looked at while asking for changes: beside the chat, at first. */
const readKept = (): Partial<Record<PaneId, Kept>> => ({
  site: { docked: true },
  artifacts: { docked: true },
  ...readStoredJson(KEY, (value) => (value && typeof value === "object" ? (value as Partial<Record<PaneId, Kept>>) : null)),
});

export const viewport = () => ({ w: window.innerWidth, h: window.innerHeight });

interface PanelsStore {
  /** The open panels, the last one in front. Closed at every launch, so
   *  nothing is read and no shell starts by itself. */
  open: readonly PaneId[];
  /** Where each one floats, until it is closed. */
  at: Partial<Record<PaneId, { x: number; y: number }>>;
  /** Size, and whether it sits beside the conversation: remembered. */
  kept: Partial<Record<PaneId, Kept>>;
  /** Whether one sits beside the conversation now: it has the window's corner. */
  beside: boolean;
  show: (id: PaneId) => void;
  hide: (id: PaneId) => void;
  toggle: (id: PaneId) => void;
  raise: (id: PaneId) => void;
  move: (id: PaneId, at: { x: number; y: number }) => void;
  /** `save` at the end of a pull, not at every step of it. */
  keep: (id: PaneId, kept: Kept, save?: boolean) => void;
}

/** The top-right panels: each opens under its button and stays until it is
 *  closed by its button, its X or Esc. */
export const usePanelsStore = create<PanelsStore>((set, get) => ({
  open: [],
  at: {},
  kept: readKept(),
  beside: false,
  show: (id) => {
    const { open, kept, at } = get();
    if (open.includes(id)) return get().raise(id);
    const view = viewport();
    const button = document.querySelector(`[data-pane-switch="${id}"]`)?.getBoundingClientRect() ?? null;
    const others: Rect[] = open.filter((other) => !kept[other]?.docked && at[other]).map((other) => fit(at[other]!, kept[other] ?? {}, other, view));
    set({ open: [...open, id], at: { ...at, [id]: spawn(button, fitWidth(kept[id]?.w ?? WIDTHS[id], view), others, view) } });
  },
  hide: (id) => set((s) => (s.open.includes(id) ? { open: s.open.filter((other) => other !== id) } : s)),
  toggle: (id) => {
    if (get().open.includes(id)) return get().hide(id);
    if (id === "site") useSites.getState().enter();
    get().show(id);
  },
  raise: (id) => set((s) => (s.open.at(-1) === id || !s.open.includes(id) ? s : { open: [...s.open.filter((other) => other !== id), id] })),
  move: (id, at) => set((s) => ({ at: { ...s.at, [id]: at } })),
  keep: (id, next, save = true) => {
    const kept = { ...get().kept, [id]: next };
    set({ kept });
    if (save) writeStored(KEY, JSON.stringify(kept));
  },
}));

/** The panels for the window: which are open and what opens them. The actions
 *  keep their identity: effects that open the terminal must not run again
 *  because something else changed. */
export function usePanels() {
  const open = usePanelsStore((s) => s.open);
  return useMemo(() => {
    const { show, hide, toggle } = usePanelsStore.getState();
    return { open, isShown: (id: PaneId) => open.includes(id), show, hide, toggle };
  }, [open]);
}
export type Panels = ReturnType<typeof usePanels>;
