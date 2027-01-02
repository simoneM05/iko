import type { ComponentProps, ReactNode } from "react";
import { cn } from "../shadcn/utils";

/** What a terminal, a page or a file shows, set into the pane that holds it:
 *  the pane is the frame, this is the glass. */
export const SCREEN = "mx-2 mb-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[14px] bg-panel-well";

/** The row over it, the same height for each: where this is, then what can be
 *  done here. */
export function PlaceBar({ className, ...props }: ComponentProps<"div">) {
  return <div {...props} className={cn("flex h-10 shrink-0 items-center gap-0.5 px-2 pb-1 text-[13px]", className)} />;
}

/** A short list to start from, in a tool that has nothing to show yet. */
export function StartList({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="k-enter flex flex-col">
      <h3 className="px-2.5 pb-1 text-[12.5px] text-fg-3">{title}</h3>
      {children}
    </section>
  );
}

export function StartRow({ icon, children, note, className, ...props }: Omit<ComponentProps<"button">, "type"> & { icon: ReactNode; note?: string }) {
  return (
    <button
      type="button"
      {...props}
      className={cn("flex h-8 w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[13.5px] text-fg-2 outline-none hover:bg-hover hover:text-fg-1 focus-visible:ring-2 focus-visible:ring-ring/60", className)}
    >
      <span className="flex shrink-0 text-fg-3">{icon}</span>
      <span className="min-w-0 truncate">{children}</span>
      {note && <span className="min-w-0 shrink-[2] truncate text-[12.5px] text-fg-3">{note}</span>}
    </button>
  );
}
