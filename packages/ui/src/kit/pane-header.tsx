import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { kx } from "./primitives";

/** The title row a panel sits under, when its container draws one: `null`
 *  while that row mounts, `undefined` when there is none. */
export const PaneHeaderSlot = createContext<HTMLElement | null | undefined>(undefined);

/**
 * A panel's own actions. They go in the container's title row (the right
 * sidebar), so a panel takes one header line, not two; elsewhere they are a
 * 40px row at the top of the panel.
 */
export function PaneHeader({ className, children }: { className?: string; children: ReactNode }) {
  const slot = useContext(PaneHeaderSlot);
  if (slot === null) return null;
  const row = (inSlot: boolean) => (
    <div className={kx("flex min-w-0 items-center gap-0.5", inSlot ? "ml-auto" : "h-10 shrink-0 justify-end border-b border-line-subtle px-3", className)}>{children}</div>
  );
  return slot ? createPortal(row(true), slot) : row(false);
}
