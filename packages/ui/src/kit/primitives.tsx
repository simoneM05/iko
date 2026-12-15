/**
 * Base controls of the new UI (docs/ricerca/design/fondamenta-visive.md).
 * Heights follow the 24/28/32 scale; every icon-only control carries an
 * aria-label and a tooltip that names the action and its shortcut.
 */
import { forwardRef, type ButtonHTMLAttributes } from "react";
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
      className={kx("shrink-0", className)}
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

const VARIANT: Record<Variant, string> = {
  primary: "bg-primary-solid text-on-primary hover:bg-primary-hover",
  secondary: "border border-line bg-sheet text-fg-1 hover:border-line-strong hover:bg-hover",
  ghost: "text-fg-2 hover:bg-hover hover:text-fg-1",
  waiting: "bg-waiting-solid text-on-amber hover:brightness-105",
  danger: "border border-line text-error hover:bg-error-bg",
};
const SIZE: Record<Size, string> = {
  sm: "h-6 gap-1 px-1.5 text-small",
  md: "h-7 gap-1.5 px-2 text-ui",
  lg: "h-8 gap-2 px-3 text-ui",
};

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
      className={kx(
        "inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md font-medium transition-colors duration-(--k-dur-instant) disabled:cursor-default disabled:opacity-50",
        VARIANT[variant],
        SIZE[size],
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
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, shortcut, size = "md", active, className, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={shortcut ? `${label} · ${shortcut}` : label}
      className={kx(
        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-2 transition-colors duration-(--k-dur-instant) hover:bg-hover hover:text-fg-1 disabled:cursor-default disabled:opacity-50",
        size === "sm" ? "size-6" : "size-7",
        active && "bg-selected text-fg-1",
        className,
      )}
      {...rest}
    >
      <Icon name={icon} size={size === "sm" ? "inline" : "ui"} />
    </button>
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
