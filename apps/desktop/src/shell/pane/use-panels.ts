import { useCallback, useMemo, useRef, useState } from "react";
import { readStoredJson, writeStored } from "@thock/ipc/storage";
import type { PaneId } from "../layout-state";
import type { SidePaneId } from "./blocks";

const KEY = "thock.shell.panels";
/** Each size: least, most, where it starts and goes back to. */
export const SIZES = { width: [300, 900, 400], height: [140, 900, 280] } as const;
export type PanelSize = keyof typeof SIZES;

/** Within its limits; what is not a number becomes the starting size. */
export function clampSize(size: PanelSize, value: unknown): number {
  const [least, most, start] = SIZES[size];
  return typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(most, Math.max(least, value))) : start;
}

/**
 * The panels around the conversation: one on the right (Changes or Files) and
 * the terminal below. Both start closed at every launch, so no shell starts by
 * itself; their sizes are remembered.
 *
 * The actions keep their identity: effects that open the terminal must not
 * run again because something else changed.
 */
export function usePanels() {
  const [side, setSide] = useState<SidePaneId | null>(null);
  const [terminal, setTerminal] = useState(false);
  const [sizes, setSizes] = useState(
    () =>
      readStoredJson(KEY, (value) => {
        const saved = (value ?? {}) as Partial<Record<PanelSize, unknown>>;
        return { width: clampSize("width", saved.width), height: clampSize("height", saved.height) };
      }) ?? { width: clampSize("width", null), height: clampSize("height", null) },
  );
  const now = useRef({ side, terminal, sizes });
  now.current = { side, terminal, sizes };

  const show = useCallback((id: PaneId) => (id === "terminal" ? setTerminal(true) : setSide(id)), []);
  const hide = useCallback((id: PaneId) => (id === "terminal" ? setTerminal(false) : setSide((at) => (at === id ? null : at))), []);
  const toggle = useCallback((id: PaneId) => {
    const shown = id === "terminal" ? now.current.terminal : now.current.side === id;
    if (shown) hide(id);
    else show(id);
  }, [show, hide]);
  const resize = useCallback((size: PanelSize, value: number) => {
    const next = { ...now.current.sizes, [size]: clampSize(size, value) };
    setSizes(next);
    writeStored(KEY, JSON.stringify(next));
  }, []);

  const isShown = (id: PaneId) => (id === "terminal" ? terminal : side === id);
  const actions = useMemo(() => ({ show, hide, toggle, resize }), [show, hide, toggle, resize]);
  return { side, terminal, ...sizes, isShown, ...actions };
}
export type Panels = ReturnType<typeof usePanels>;
