import { useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import Check from "lucide-react/dist/esm/icons/check";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import { cn } from "../../../shadcn/utils";
import { PopoverAnchor } from "../../../shadcn/popover";
import { DropdownPopover } from "./dropdown";

/**
 * The one list behind every panel of the composer: model, effort, permissions,
 * branch, limits. A glass panel of 38px rows, with an optional second glass
 * panel beside it for what the pointed row has to say.
 *
 *   <Dropdown …>
 *     <DropdownTrigger>…</DropdownTrigger>
 *     <GlassPopover aria-label="Models" side={<GlassSide …/>}>
 *       <GlassRow checked>…</GlassRow>
 *     </GlassPopover>
 *   </Dropdown>
 */
export function GlassPopover({ placement = "top end", over = "tray", width = 236, className, side, children, ...aria }: {
  "aria-label": string;
  placement?: "top end" | "top start";
  /** Opens above the whole tray, or right above its own button. */
  over?: "tray" | "trigger";
  width?: number;
  className?: string;
  /** A GlassSide, or another panel that places itself beside this one. */
  side?: ReactNode;
  children: ReactNode;
}) {
  // Beside the trigger, but above the whole tray: the text being written and
  // the row that opened the panel stay in sight.
  const markRef = useRef<HTMLSpanElement>(null);
  const anchorRef = useRef({
    getBoundingClientRect: () => {
      const mark = markRef.current;
      const trigger = mark?.previousElementSibling?.getBoundingClientRect() ?? new DOMRect();
      if (over === "trigger") return trigger;
      const tray = mark?.closest("[data-composer-tray]")?.getBoundingClientRect();
      if (!tray) return trigger;
      // Never past the tray's own edges.
      const left = placement === "top start" ? Math.max(trigger.left, tray.left) : trigger.left;
      return new DOMRect(left, tray.top, trigger.right - left, tray.height);
    },
  });
  return (
    <>
    <span ref={markRef} hidden />
    <PopoverAnchor virtualRef={anchorRef} />
    <DropdownPopover {...aria} placement={placement} offset={over === "trigger" ? 6 : 8} className="k-glass-host">
      <div
        data-glass-panel
        style={{ width }}
        className={cn(
          "k-glass relative flex max-h-(--radix-popover-content-available-height) max-w-[calc(100vw-32px)] flex-col overflow-y-auto p-1.5",
          className,
        )}
      >
        {children}
      </div>
      {side}
    </DropdownPopover>
    </>
  );
}

const ROW =
  "flex min-h-[38px] w-full shrink-0 cursor-pointer items-center gap-[11px] rounded-xl px-3 py-1.5 text-left text-[13.5px] leading-5 text-foreground outline-none transition-colors duration-(--k-dur-fast) focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset";

export interface GlassRowProps extends Omit<ComponentPropsWithoutRef<"button">, "type"> {
  /** The current choice: lit, with a check at the end. */
  checked?: boolean;
  /** Its side panel is open. */
  active?: boolean;
  /** Ends with an arrow: the row opens something. */
  opens?: boolean;
}

export function GlassRow({ checked, active, opens, className, children, ...props }: GlassRowProps) {
  const inert = props.disabled || props["aria-disabled"] === true;
  return (
    <button
      type="button"
      className={cn(
        ROW,
        checked && !active && "bg-(--k-glass-selected)",
        active && "bg-(--k-glass-hover)",
        inert ? "cursor-not-allowed opacity-45" : !checked && "hover:bg-(--k-glass-hover)",
        className,
      )}
      {...props}
    >
      {children}
      {checked && <Check aria-hidden className="ml-auto size-4 shrink-0" />}
      {opens && <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
    </button>
  );
}

export function GlassDivider() {
  return <div aria-hidden className="mx-3 my-1.5 h-px shrink-0 bg-(--k-glass-line)" />;
}

/** Between the list and its side panel, and from the window edge. */
const GAP = 8;

type Placement = { where: "left" | "right" | "above"; bottom: number };

/** The second panel, beside the list on the side with room for it (above it on
 *  a narrow window). Centred on `anchor` when given, else on the list's foot. */
export function GlassSide({ prefer, width, anchor, className, children, ...props }: {
  prefer: "left" | "right";
  width: number;
  /** The row this panel speaks about. */
  anchor?: HTMLElement | null;
} & ComponentPropsWithoutRef<"div">) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Placement>({ where: prefer, bottom: 0 });
  useLayoutEffect(() => {
    const panel = ref.current;
    const list = panel?.parentElement?.querySelector<HTMLElement>("[data-glass-panel]");
    if (!panel || !list) return;
    const update = () => {
      const box = list.getBoundingClientRect();
      const need = width + GAP * 2;
      const room = { left: box.left, right: window.innerWidth - box.right };
      const other = prefer === "left" ? "right" : "left";
      const where = room[prefer] >= need ? prefer : room[other] >= need ? other : "above";
      let bottom = 0;
      if (anchor && where !== "above") {
        // offset* ignores the opening animation, unlike a client rect.
        const middle = list.offsetHeight - (anchor.offsetTop - list.scrollTop + anchor.offsetHeight / 2);
        const top = list.offsetHeight - panel.offsetHeight;
        bottom = Math.max(0, Math.min(middle - panel.offsetHeight / 2, Math.max(0, top)));
      }
      setPlace((old) => (old.where === where && old.bottom === bottom ? old : { where, bottom }));
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  });
  return (
    <div
      ref={ref}
      data-glass-side
      style={{ width, bottom: place.where === "above" ? undefined : place.bottom }}
      className={cn(
        "k-glass absolute max-w-[calc(100vw-32px)] p-1.5 text-[13.5px] leading-5",
        place.where === "left" && "right-full mr-2",
        place.where === "right" && "left-full ml-2",
        place.where === "above" && (prefer === "left" ? "right-0 bottom-full mb-2" : "bottom-full left-0 mb-2"),
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
