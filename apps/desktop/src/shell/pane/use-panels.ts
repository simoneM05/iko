import { useCallback, useMemo, useRef, useState } from "react";
import type { PaneId } from "../layout-state";

/**
 * The top-right panels, one at a time. Closed at every launch, so nothing is
 * read and no shell starts by itself.
 *
 * The actions keep their identity: effects that open the terminal must not
 * run again because something else changed.
 */
export function usePanels() {
  const [open, setOpen] = useState<PaneId | null>(null);
  const now = useRef(open);
  now.current = open;
  const show = useCallback((id: PaneId) => setOpen(id), []);
  const hide = useCallback((id: PaneId) => setOpen((at) => (at === id ? null : at)), []);
  const toggle = useCallback((id: PaneId) => setOpen(now.current === id ? null : id), []);
  const isShown = useCallback((id: PaneId) => open === id, [open]);
  return useMemo(() => ({ open, isShown, show, hide, toggle }), [open, isShown, show, hide, toggle]);
}
export type Panels = ReturnType<typeof usePanels>;
