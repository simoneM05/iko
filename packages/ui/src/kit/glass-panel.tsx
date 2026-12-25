import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { cn } from "../shadcn/utils";

/**
 * One glass of a top-right panel (Git, Files, Terminal). The host lays them
 * from the right edge: the first is the list, the next ones open on its left.
 * A glass never contains another one (glass.css): two glasses are siblings.
 */
export const GlassPanel = forwardRef<HTMLElement, ComponentPropsWithoutRef<"section"> & { width: number }>(
  function GlassPanel({ width, className, style, ...props }, ref) {
    return (
      <section
        ref={ref}
        data-panel-glass
        style={{ width, ...style }}
        className={cn("k-glass pointer-events-auto flex max-h-full min-h-0 min-w-0 flex-col overflow-hidden text-[13.5px] leading-5", className)}
        {...props}
      />
    );
  },
);

/** What a top-right panel gets from its host (shell/pane/PanelHost.tsx). It
 *  renders one GlassPanel or more, side by side, and nothing around them. */
export interface GlassPanelContent {
  workspacePath: string;
  /** False while it stays mounted but is not on screen: it then reads and
   *  watches nothing. */
  visible: boolean;
  onClose: () => void;
}
