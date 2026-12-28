import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
  /** The Browser as the chat on screen has it. */
  followSite: (open: boolean) => void;
  move: (id: PaneId, at: { x: number; y: number }) => void;
  /** `save` at the end of a pull, not at every step of it. */
  keep: (id: PaneId, kept: Kept, save?: boolean) => void;
}

/** Each chat has its own Browser, open or not; the other panels are the window's. */
function tellSite(open: boolean) {
  const { chat, setOpen } = useSites.getState();
  if (chat !== null) setOpen(chat, open);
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
    if (id === "site") tellSite(true);
    set({ open: [...open, id], at: { ...at, [id]: spawn(button, fitWidth(kept[id]?.w ?? WIDTHS[id], view), others, view) } });
  },
  hide: (id) => {
    if (id === "site") tellSite(false);
    set((s) => (s.open.includes(id) ? { open: s.open.filter((other) => other !== id) } : s));
  },
  followSite: (on) => {
    const { open, at } = get();
    if (open.includes("site") === on) return;
    if (!on) return set({ open: open.filter((other) => other !== "site") });
    get().show("site");
    // Back where it was, not under its button again.
    if (at.site) set((s) => ({ at: { ...s.at, site: at.site } }));
  },
  toggle: (id) => (get().open.includes(id) ? get().hide(id) : get().show(id)),
  raise: (id) => set((s) => (s.open.at(-1) === id || !s.open.includes(id) ? s : { open: [...s.open.filter((other) => other !== id), id] })),
  move: (id, at) => set((s) => ({ at: { ...s.at, [id]: at } })),
  keep: (id, next, save = true) => {
    const kept = { ...get().kept, [id]: next };
    set({ kept });
    if (save) writeStored(KEY, JSON.stringify(kept));
  },
}));

/** `value`, but never changed while a button of the mouse is down: what moves
 *  the page under a press would make its click land elsewhere. */
function useSettled<T>(value: T): T {
  const [settled, setSettled] = useState(value);
  const latest = useRef(value);
  latest.current = value;
  const down = useRef(false);
  useEffect(() => {
    const press = () => {
      down.current = true;
    };
    const release = (event: Event) => {
      // The field that loses the focus with the press is not the window.
      if (event.type === "blur" && event.target !== window) return;
      down.current = false;
      // After the click this ends in, unless the next press is already down.
      setTimeout(() => {
        if (!down.current) setSettled(latest.current);
      });
    };
    // The system took the end of the press: a drag of the window does.
    const moved = (event: PointerEvent) => {
      if (down.current && event.buttons === 0) release(event);
    };
    const ends = ["pointerup", "pointercancel", "dragend", "blur"] as const;
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("pointermove", moved, true);
    for (const end of ends) window.addEventListener(end, release, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointermove", moved, true);
      for (const end of ends) window.removeEventListener(end, release, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (!down.current) setSettled(value);
  }, [value]);
  return settled;
}

/** Opens and closes the Browser as each chat left it: the one with the focus,
 *  with several on screen. Returns the chat it now belongs to. */
export function useBrowserOfChat(active: string | null): string | null {
  const settled = useSettled(active);
  // A new chat that got its id is the same one: it does not wait.
  const chat = useSites((s) => (settled !== null && settled !== active && s.chat === active ? active : settled));
  const open = useSites((s) => chat !== null && s.byChat[chat]?.open === true);
  useLayoutEffect(() => {
    useSites.setState({ chat });
    usePanelsStore.getState().followSite(open);
  }, [chat, open]);
  return chat;
}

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
