import { createContext, forwardRef, useContext, type ComponentPropsWithoutRef, type PointerEvent, type ReactNode } from "react";
import { cn } from "../shadcn/utils";

/**
 * What the host (shell/pane/PanelHost.tsx) decides for the main glass of a
 * panel: its size, how it is moved, and the buttons at the end of its header.
 */
export interface PanelFrame {
  width: number;
  /** Null: as tall as what is in it, up to its own limit. */
  height: number | null;
  /** Beside the conversation, as a sheet of its own, instead of over it. */
  docked: boolean;
  tools: ReactNode;
  /** Over its header: what the host says about the folder it shows. */
  top?: ReactNode;
  /** The edges that resize it. */
  edges: ReactNode;
  onGrab: (event: PointerEvent<HTMLElement>) => void;
  /** The glass beside it: as wide as asked, or as the window leaves it. */
  side: { width: number; edge: ReactNode };
}
export const PanelFrameContext = createContext<PanelFrame | null>(null);

/** Pin and close, at the end of a panel's header. */
export const PanelTools = () => useContext(PanelFrameContext)?.tools ?? null;

/**
 * One glass of a top-right panel (Git, Files, Terminal). The `main` one is the
 * list: the host gives it its size and its place. The next one opens beside it,
 * and the host gives it its width.
 * A glass never contains another one (glass.css): two glasses are siblings.
 * A `data-panel-grab` inside the main one (its header) is what moves it.
 */
export const GlassPanel = forwardRef<HTMLElement, ComponentPropsWithoutRef<"section"> & { width: number; main?: boolean }>(
  function GlassPanel({ width, main, className, style, children, ...props }, ref) {
    const given = useContext(PanelFrameContext);
    const frame = main ? given : null;
    const size = frame ? { width: frame.width, ...(frame.height !== null && { height: frame.height, maxHeight: "none" }) } : { width: given?.side.width ?? width };
    return (
      <section
        ref={ref}
        data-panel-glass
        data-panel-frame={frame ? (frame.docked ? "docked" : "floating") : undefined}
        style={{ ...style, ...size }}
        className={cn(
          "pointer-events-auto flex max-h-full min-h-0 min-w-0 flex-col overflow-hidden text-[13.5px] leading-5",
          className,
          frame ? "relative shrink-0" : given && "relative",
          frame?.docked ? "rounded-[var(--k-radius-sheet)] bg-sheet shadow-[var(--k-shadow-card)]" : "k-glass",
        )}
        onPointerDown={frame?.onGrab}
        {...props}
      >
        {frame?.top}
        {children}
        {frame ? frame.edges : given?.side.edge}
      </section>
    );
  },
);

/** What a top-right panel gets from its host (shell/pane/PanelHost.tsx). It
 *  renders one GlassPanel or more, side by side, and nothing around them. */
export interface GlassPanelContent {
  workspacePath: string;
  /** The conversation it is beside, by session key: the Artifacts panel lists
   *  what it published. */
  chat?: string;
  /** The project whose pages the Browser shows: it follows `workspacePath`,
   *  but never while a button of the mouse is down. */
  browserProject?: string;
  /** False while it stays mounted but is not on screen: it then reads and
   *  watches nothing. */
  visible: boolean;
  onClose: () => void;
}
