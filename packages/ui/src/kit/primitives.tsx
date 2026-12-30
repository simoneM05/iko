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

const STATUS_CLASS: Record<Exclude<RunStatus, "idle" | "unseen" | "working">, string> = {
  waiting: "text-waiting",
  done: "text-done",
  error: "text-error",
};

const WORKING_GRID = [0.55, 0.3, 0.15, 0.85, 0.55, 0.3, 1, 0.85, 0.55];

/** "At work", said the same way wherever a chat or an agent is listed: the grid
 *  of the live line of the chat (`AgentThinking`), small and still. Only that
 *  line moves, so many chats at work do not make a screen full of spinners. */
export function WorkingMark({ label }: { label?: string }) {
  return (
    <span
      data-working=""
      className="inline-grid size-3.5 shrink-0 grid-cols-[repeat(3,3px)] place-content-center gap-px text-working"
      aria-label={label}
      aria-hidden={label ? undefined : true}
      role={label ? "img" : undefined}
    >
      {WORKING_GRID.map((opacity, dot) => <span key={dot} className="size-[3px] rounded-[1px] bg-current" style={{ opacity }} />)}
    </span>
  );
}

/** Status shape + colour (never colour alone): the working grid, raised hand, check,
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
  if (status === "working") return <WorkingMark label={label} />;
  return <Icon name={status} size="inline" className={STATUS_CLASS[status]} label={label} />;
}

/** The app's mark, the same drawing as the app icon (src-tauri/icons/iko-icon.svg):
 *  "iko" in round strokes on a dark tile, the dot of the i in the accent. */
export function ThockMark({ size = 22 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="2 2 60 60" className="shrink-0">
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#141518" />
      <g
        fill="none"
        stroke="#f4f4f2"
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        transform="translate(-1.5 2.5)"
      >
        <path d="M12.5 27v17" />
        <path d="M21 14v30" />
        <path d="M31 26l-9.5 10M25.5 32.5L32 44" />
        <circle cx="47" cy="35.5" r="8.5" />
      </g>
      <circle cx="11" cy="20" r="3.6" fill="var(--k-accent, #ff6b2c)" />
    </svg>
  );
}
