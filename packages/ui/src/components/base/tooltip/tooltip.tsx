import { useEffect, useRef, useState, type ComponentProps, type ComponentType, type ReactNode } from "react";
import Info from "lucide-react/dist/esm/icons/info";
import {
  Tooltip as ShadcnTooltip,
  TooltipContent as ShadcnContent,
  TooltipTrigger as ShadcnTrigger,
} from "../../../shadcn/tooltip";
import { cn } from "../../../shadcn/utils";

/**
 * The shadcn/ui tooltip with the app's delay. The trigger is one element that
 * takes a ref and passes its props on:
 *
 *   <Tooltip>
 *     <TooltipTrigger><button …/></TooltipTrigger>
 *     <TooltipContent>Hint</TooltipContent>
 *   </Tooltip>
 *
 * Never put essential text here: touch cannot reach it.
 */
export function Tooltip({ delay = 500, ...props }: { delay?: number } & Omit<ComponentProps<typeof ShadcnTooltip>, "delayDuration">) {
  return <ShadcnTooltip delayDuration={delay} {...props} />;
}

export function TooltipTrigger({ children }: { children: ReactNode }) {
  return <ShadcnTrigger asChild>{children}</ShadcnTrigger>;
}

export function TooltipContent({ className, children }: { className?: string; children: ReactNode }) {
  return <ShadcnContent className={cn("max-w-[min(360px,calc(100vw-32px))]", className)}>{children}</ShadcnContent>;
}

/** A small card instead of a one-line hint: a title and `dt`/`dd` rows. */
export function TooltipPanel({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <ShadcnContent
      sideOffset={6}
      arrow={false}
      className={cn("max-w-[min(320px,calc(100vw-32px))] min-w-[220px] border bg-popover px-3 py-2 text-popover-foreground shadow-md", className)}
    >
      <div className="mb-1.5 font-medium">{title}</div>
      <dl className="m-0 flex flex-col gap-1">{children}</dl>
    </ShadcnContent>
  );
}

/**
 * ⓘ next to a label. A tooltip only opens on hover or focus; this one also
 * stays open after a click, until a press outside, Escape, a scroll or a
 * second click.
 */
export function InfoTip({ label, icon: Icon = Info, tone = "hint" }: {
  label: string;
  icon?: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  /** Red while something failed, green once it went through. */
  tone?: "hint" | "error" | "success";
}) {
  const [hoverOpen, setHoverOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!pinned) return;
    const unpin = () => setPinned(false);
    const onPointerDown = (e: PointerEvent) => {
      if (!triggerRef.current?.contains(e.target as Node)) unpin();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") unpin();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", unpin, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", unpin, true);
    };
  }, [pinned]);

  return (
    <Tooltip open={pinned || hoverOpen} onOpenChange={setHoverOpen} delay={300}>
      <TooltipTrigger>
        <button
          ref={triggerRef}
          type="button"
          aria-label={label}
          // Never let the hint click bubble into a surrounding clickable row.
          onClick={(e) => {
            e.stopPropagation();
            setPinned((p) => !p);
          }}
          className={cn(
            "inline-flex shrink-0 cursor-help items-center justify-center rounded-full transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            tone === "error" ? "text-destructive" : tone === "success" ? "text-notification-success-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          <Icon className="size-3.5" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[320px] whitespace-pre-line">{label}</TooltipContent>
    </Tooltip>
  );
}
