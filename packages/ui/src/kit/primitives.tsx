/**
 * Base controls of the new UI (docs/ricerca/design/fondamenta-visive.md).
 * Heights follow the 24/28/32 scale; every icon-only control carries an
 * aria-label and a tooltip that names the action and its shortcut.
 */
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { buttonVariants } from "../shadcn/button";
import { cn } from "../shadcn/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "../shadcn/tooltip";
import { icons, iconSizes, type IconName, type IconSize } from "./icons";

/** Joins class names without tailwind-merge: the old merge config does not
 *  know the new text-* sizes and would drop them as "duplicate colors". */
export function kx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function Icon({
  name,
  size = "ui",
  className,
  label,
}: {
  name: IconName;
  size?: IconSize;
  className?: string;
  /** Meaningful icon without visible text next to it. */
  label?: string;
}) {
  const Glyph = icons[name];
  const s = iconSizes[size];
  return (
    <Glyph
      width={s.size}
      height={s.size}
      strokeWidth={s.strokeWidth}
      className={kx("shrink-0", s.className, className)}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "img" : undefined}
    />
  );
}

/**
 * Keyboard shortcut drawn as keycaps: Thock is named after the sound of a
 * mechanical key, so each key is a small cap seen from the front, its lower
 * edge one step darker. "Ctrl Shift G" becomes three caps.
 */
export function Kbd({ children, className }: { children: string; className?: string }) {
  const keys = children.split(/\s+/).filter(Boolean);
  return (
    <kbd className={kx("inline-flex shrink-0 items-center gap-0.5 font-normal", className)}>
      {keys.map((key, i) => (
        <span
          key={i}
          className="k-tnum inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-b-2 border-key-edge bg-key px-1 font-code text-[10.5px] leading-none text-key-fg"
        >
          {key}
        </span>
      ))}
    </kbd>
  );
}

type Variant = "primary" | "secondary" | "ghost" | "waiting" | "danger";
type Size = "sm" | "md" | "lg";

/** Kit names onto the shadcn/ui button (packages/ui/src/shadcn/button.tsx),
 *  which holds the actual styles. */
const VARIANT = {
  primary: "default",
  secondary: "outline",
  ghost: "ghost",
  waiting: "waiting",
  danger: "danger",
} as const satisfies Record<Variant, string>;
const SIZE = { sm: "xs", md: "sm", lg: "default" } as const satisfies Record<Size, string>;

export interface KButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: IconName;
  /** Shortcut shown inside the button, e.g. "Ctrl N". */
  shortcut?: string;
  active?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, KButtonProps>(function Button(
  { variant = "secondary", size = "md", icon, shortcut, active, className, children, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      data-slot="button"
      data-variant={variant}
      className={cn(
        buttonVariants({ variant: VARIANT[variant], size: SIZE[size] }),
        "disabled:cursor-default",
        active && "bg-selected text-fg-1",
        className,
      )}
      {...rest}
    >
      {icon && <Icon name={icon} size={size === "sm" ? "inline" : "ui"} />}
      {children}
      {shortcut && <Kbd className="ml-auto pl-1">{shortcut}</Kbd>}
    </button>
  );
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconName;
  /** Accessible name; also the tooltip text. */
  label: string;
  shortcut?: string;
  size?: "sm" | "md";
  active?: boolean;
  /** Where the tooltip opens; "left" for controls on the window's right edge. */
  tooltipSide?: "top" | "right" | "bottom" | "left";
}

/** Icon-only control: shadcn/ui button (icon sizes) plus a Radix tooltip that
 *  names the action and shows its keycaps. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, shortcut, size = "md", active, tooltipSide = "bottom", className, type = "button", ...rest },
  ref,
) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          ref={ref}
          type={type}
          aria-label={label}
          data-slot="button"
          className={cn(
            buttonVariants({ variant: "ghost", size: size === "sm" ? "icon-xs" : "icon-sm" }),
            "disabled:cursor-default",
            active && "bg-selected text-fg-1",
            className,
          )}
          {...rest}
        >
          <Icon name={icon} />
        </button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide}>
        {label}
        {shortcut && <span className="ml-2 opacity-70">{shortcut}</span>}
      </TooltipContent>
    </Tooltip>
  );
});

export type RunStatus = "working" | "waiting" | "done" | "error" | "idle" | "unseen";

const STATUS_CLASS: Record<Exclude<RunStatus, "idle" | "unseen">, string> = {
  working: "text-working animate-spin",
  waiting: "text-waiting k-pulse",
  done: "text-done",
  error: "text-error",
};

/** Status shape + colour (never colour alone): spinner, raised hand, check,
 *  cross. Idle is an empty slot so titles stay aligned; unseen is a dot. */
export function StatusMark({ status, label }: { status: RunStatus; label?: string }) {
  if (status === "idle") return <span className="inline-block size-3.5 shrink-0" aria-hidden />;
  if (status === "unseen") {
    return (
      <span className="inline-flex size-3.5 shrink-0 items-center justify-center" aria-label={label} role={label ? "img" : undefined}>
        <span className="size-1.5 rounded-full bg-accent-solid" />
      </span>
    );
  }
  return <Icon name={status} size="inline" className={STATUS_CLASS[status]} label={label} />;
}

/** Thock's mark: one keycap in the accent, its lower edge a step darker,
 *  with the name's first letter as the legend. */
export function ThockMark({ size = 22 }: { size?: number }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: Math.round(size * 0.6), borderBottomWidth: Math.max(2, Math.round(size / 7)) }}
      className="inline-flex shrink-0 items-center justify-center rounded-[27%] border-[color-mix(in_srgb,var(--k-accent)_70%,black)] bg-accent-solid pb-px font-semibold leading-none text-[var(--k-on-accent)]"
    >
      t
    </span>
  );
}
