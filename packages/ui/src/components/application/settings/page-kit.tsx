/**
 * What the settings pages are built from: tiles that light up in their own
 * colour, small icons in a tray, the one plain sentence, the choice in a row.
 * The card a tile grows into is in growing-card.tsx.
 *
 * Hover: the whole tile gets a step more of its own colour, also while the
 * pointer is on the switch inside it; what is chosen always reads stronger
 * than what is hovered. Nothing moves or changes width when it is pressed.
 */
import { createContext, useContext, type ButtonHTMLAttributes, type CSSProperties, type HTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Search from "../../../icons/search";
import { RadioGroup, RadioGroupOption } from "../../../shadcn/radio-group";
import { cn } from "../../../shadcn/utils";

// ---- colour

/** Colours of one tile: its own, and two inks for marks on it. Read by LIT and INK. */
export const toneStyle = (color: string, ink?: readonly [dark: string, light: string]) =>
  ({
    "--svc": color,
    "--svc-dark": ink?.[0] ?? `color-mix(in oklab, ${color} 55%, #fff)`,
    "--svc-light": ink?.[1] ?? `color-mix(in oklab, ${color} 70%, #000)`,
  }) as CSSProperties;
/** Fill of a tile that is on, and its step on hover. */
export const LIT = "bg-[color-mix(in_oklab,var(--svc)_17%,#fff)] dark:bg-[color-mix(in_oklab,var(--svc)_36%,oklch(0.2_0_0))]";
export const LIT_HOVER = "hover:bg-[color-mix(in_oklab,var(--svc)_25%,#fff)] dark:hover:bg-[color-mix(in_oklab,var(--svc)_44%,oklch(0.2_0_0))]";
/** Fill of a tile that is off, of a tray, of a plain card. */
export const OFF = "bg-muted dark:bg-[oklch(0.185_0_0)]";
export const OFF_HOVER = "hover:bg-[color-mix(in_oklab,var(--foreground)_5%,var(--muted))] dark:hover:bg-[oklch(0.225_0_0)]";
/** Colour of the mark on a lit tile, and of small text on any tone. */
export const INK = "text-(--svc-light) dark:text-(--svc-dark)";
export const ON_TONE = "text-foreground/78";
export const FOCUS = "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

// ---- the page's title row

interface HeaderSlots {
  subtitle: HTMLElement | null;
  actions: HTMLElement | null;
}
const HeaderSlotsContext = createContext<HeaderSlots | null>(null);
/** The settings shell gives its two places on the title row to the page. */
export const HeaderSlotsProvider = HeaderSlotsContext.Provider;

/** Quiet text next to the page title (which engine the page is about). */
export function HeaderSubtitle({ children }: { children: ReactNode }) {
  const slots = useContext(HeaderSlotsContext);
  if (!slots) return <span>{children}</span>;
  return slots.subtitle && createPortal(<span className="text-[15px] font-normal text-muted-foreground">{children}</span>, slots.subtitle);
}

/** Search, engine bar, "New…": on the title row, left of the page's tabs, so
 *  that what comes and goes never moves the tabs. */
export function HeaderActions({ children }: { children: ReactNode }) {
  const slots = useContext(HeaderSlotsContext);
  if (!slots) return <div className="flex flex-wrap items-center gap-4">{children}</div>;
  return slots.actions && createPortal(children, slots.actions);
}

export function SearchField({ value, onChange, label, placeholder = label, onEnter, className }: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  onEnter?: () => void;
  className?: string;
}) {
  return (
    <label className={cn("flex h-10 min-w-48 flex-[0_1_270px] cursor-text items-center gap-2.5 rounded-xl bg-muted px-3.5 focus-within:ring-[3px] focus-within:ring-ring/50 max-sm:flex-[1_1_100%] dark:bg-card", className)}>
      <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <input
        value={value}
        autoComplete="off"
        spellCheck={false}
        aria-label={label}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) onEnter?.();
          // Clears first; only an empty field lets Esc leave the page.
          if (event.key === "Escape" && value) {
            event.preventDefault();
            event.stopPropagation();
            onChange("");
          }
        }}
        className="h-full min-w-0 flex-1 bg-transparent text-ui outline-none placeholder:text-muted-foreground"
      />
    </label>
  );
}

// ---- text

/** The one sentence a page opens with. Wrap the quieter half in <Quiet>. */
export const Lead = ({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) => (
  <p className={cn("mb-5 text-[22px] leading-[30px] font-medium tracking-[-0.012em] text-balance", className)} {...props} />
);
export const Quiet = ({ children }: { children: ReactNode }) => <span className="text-muted-foreground">{children}</span>;
export const GroupTitle = ({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) => (
  <h2 className={cn("mt-8 mb-3 text-ui font-semibold first:mt-0", className)} {...props} />
);

// ---- small controls

export const PILL =
  "inline-flex h-[30px] shrink-0 cursor-pointer items-center gap-2 rounded-full bg-foreground/8 px-3.5 text-small font-medium whitespace-nowrap text-foreground transition-colors duration-150 outline-none hover:bg-foreground/16 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50";
export const PILL_PRIMARY = "bg-primary text-primary-foreground hover:bg-primary/85";
export const PILL_QUIET = "bg-transparent text-muted-foreground hover:bg-foreground/8 hover:text-foreground";
/** A pill that is a choice of its own (engines a skill is on for, a group). */
export const CHOICE =
  "inline-flex h-9 cursor-pointer items-center gap-2 rounded-full px-3.5 text-ui font-medium whitespace-nowrap transition-[background-color,color,box-shadow] duration-150 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-pressed:bg-foreground/10 aria-pressed:hover:bg-foreground/16 aria-[pressed=false]:text-muted-foreground aria-[pressed=false]:ring-1 aria-[pressed=false]:ring-border aria-[pressed=false]:ring-inset aria-[pressed=false]:hover:text-foreground aria-[pressed=false]:hover:ring-foreground/30";
export const FIELD =
  "h-10 w-full rounded-xl bg-foreground/7 px-3.5 text-ui outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** Look of the bar and of one choice in it; the settings tabs share it. */
export const SEGMENTS = "inline-flex max-w-full shrink-0 overflow-x-auto rounded-[12px] bg-muted p-[3px] [scrollbar-width:none] dark:bg-card";
export const SEGMENT = "h-[34px] shrink-0 cursor-pointer rounded-[10px] px-3.5 text-ui font-medium whitespace-nowrap transition-colors duration-150";
export const segmentTone = (on: boolean) =>
  on ? "bg-background text-foreground dark:bg-[oklch(0.31_0_0)]" : "text-muted-foreground hover:text-foreground";

/** One choice out of a few, in a row. Every choice keeps its width. */
export function Segments<T extends string>({ label, value, options, onChange, small = false, disabled, className }: {
  label: string;
  value: T | null;
  options: readonly { value: T; label: ReactNode; ariaLabel?: string }[];
  onChange: (value: T) => void;
  /** The size used inside a card. */
  small?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <RadioGroup
      aria-label={label}
      orientation="horizontal"
      value={value ?? ""}
      disabled={disabled}
      onValueChange={(next) => onChange(next as T)}
      className={cn(SEGMENTS, "gap-0", small && "bg-foreground/7 dark:bg-foreground/7", className)}
    >
      {options.map((option) => (
        <RadioGroupOption
          key={option.value}
          value={option.value}
          aria-label={option.ariaLabel}
          className={cn(SEGMENT, small && "h-7 px-2.5 text-small", segmentTone(option.value === value))}
        >
          {option.label}
        </RadioGroupOption>
      ))}
    </RadioGroup>
  );
}

// ---- tiles

export const TILE_GRID = "grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2 min-[900px]:grid-cols-3";

/**
 * A tile: mark, name, one line, and at most one control at the top right. The
 * face opens it; put `data-tile` ids in GrowingCard's `tileId`.
 */
export function Tile({ id, color, ink, lit, mark, title, line, control, onOpen, className, style, ...props }: Omit<HTMLAttributes<HTMLLIElement>, "title" | "color"> & {
  id: string;
  color: string;
  ink?: readonly [string, string];
  lit: boolean;
  mark: ReactNode;
  title: string;
  line?: ReactNode;
  control?: ReactNode;
  onOpen: () => void;
}) {
  return (
    <li
      data-tile={id}
      data-lit={lit}
      style={{ ...toneStyle(color, ink), ...style }}
      className={cn("relative h-[132px] rounded-[18px] transition-colors duration-200 motion-reduce:transition-none", lit ? [LIT, LIT_HOVER] : [OFF, OFF_HOVER], className)}
      {...props}
    >
      <button type="button" aria-haspopup="dialog" onClick={onOpen} className={cn("absolute inset-0 flex w-full cursor-pointer flex-col items-start rounded-[18px] p-4 text-left", FOCUS)}>
        <span className={cn("text-muted-foreground transition-colors duration-200", lit && INK)}>{mark}</span>
        <span className="mt-auto max-w-full truncate text-[15px] leading-5 font-medium" title={title}>{title}</span>
        {line != null ? <span className={cn("max-w-full truncate text-small text-muted-foreground", lit && ON_TONE)}>{line}</span> : null}
      </button>
      {control != null ? <div className="absolute top-3.5 right-3.5 flex items-center gap-2">{control}</div> : null}
    </li>
  );
}

/** A plain rounded card, the tray under small icons and rows. */
export const Tray = ({ className, ...props }: HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("rounded-[18px] p-[18px] transition-colors", OFF, className)} {...props} />
);
export const MINI_GRID = "-mx-2.5 mt-3.5 grid list-none grid-cols-[repeat(auto-fill,minmax(82px,1fr))] gap-1";

/** A small icon with its name under it; `state` "missing" is only an outline. */
export function MiniTile({ id, color = "var(--muted-foreground)", state, mark, name, className, ...props }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "color" | "id" | "name"> & {
  id: string;
  color?: string;
  state: "on" | "off" | "missing";
  mark: ReactNode;
  name: string;
}) {
  return (
    <button
      type="button"
      data-tile={id}
      data-mini=""
      data-lit={state === "on"}
      title={name}
      style={toneStyle(color)}
      className={cn("group flex min-w-0 cursor-pointer flex-col items-center gap-2 rounded-[14px] px-1 pt-2.5 pb-2 text-[12.5px] leading-4", FOCUS, className)}
      {...props}
    >
      <span
        className={cn(
          "grid size-[50px] place-items-center rounded-[14px] transition-[background-color,translate,box-shadow] duration-200 group-hover:-translate-y-[3px] motion-reduce:transition-none motion-reduce:group-hover:translate-y-0",
          state === "on" && [INK, "bg-[color-mix(in_oklab,var(--svc)_23%,#fff)] group-hover:bg-[color-mix(in_oklab,var(--svc)_33%,#fff)] dark:bg-[color-mix(in_oklab,var(--svc)_42%,oklch(0.2_0_0))] dark:group-hover:bg-[color-mix(in_oklab,var(--svc)_52%,oklch(0.2_0_0))]"],
          state === "off" && "bg-foreground/8 text-muted-foreground group-hover:bg-foreground/15",
          state === "missing" && "text-muted-foreground ring-[1.5px] ring-border ring-inset group-hover:ring-foreground/34",
        )}
      >
        {mark}
      </span>
      <span className={cn("max-w-full truncate transition-colors group-hover:text-foreground", state === "on" ? "text-foreground" : "text-muted-foreground")}>{name}</span>
    </button>
  );
}

/** A thin bar, 0–100. */
export const Meter = ({ value, label, className, color = "var(--foreground)" }: { value: number; label?: string; className?: string; color?: string }) => (
  <span role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} className={cn("block h-[7px] overflow-hidden rounded-full bg-foreground/15", className)}>
    <span className="block h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: color }} />
  </span>
);

/** The 38px switch of the tiles and their cards. */
export const SWITCH = "data-[size=default]:h-[22px] data-[size=default]:w-[38px] data-[state=unchecked]:bg-foreground/20 [&>span]:size-[18px]! [&>span]:data-[state=checked]:translate-x-[17px]! [&>span]:data-[state=unchecked]:translate-x-px!";
