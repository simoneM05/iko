import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type MouseEvent,
  type ReactNode,
} from "react";
import { kx } from "../../../kit/primitives";

/**
 * Shared row chrome for the settings pages
 * (docs/ricerca/design/impostazioni.md §5.2–5.3, kit tokens in kit/tokens.css).
 *
 * Every settings group is the same recipe:
 *   card   bg-sheet + 1px border-line, radius 12, no shadow. Rows draw their
 *          own separators (1px line-subtle), inset 16px from the left edge.
 *   row    px 16 py 10, min-height 48 (56 with a description), title 13/20
 *          fg-1, description 12/16 fg-2 that wraps (never truncated), one
 *          control on the right. Clicking the row's background toggles the
 *          row's switch, so the whole row is the target.
 *   flat   the card of General and Appearance: raised fill, 4px inner padding,
 *          rows without separators; with an `icon` the row is 60px high and
 *          opens with a 34px tile.
 *   anchor optional `anchor` for the settings search: the shell scrolls the
 *          row into view and flashes it after a search hit opens the page
 *          (`settings-shell.tsx`), so the row carries `data-setting-anchor`
 *          and matches the hit's `anchor` (see `settings-search.ts`). A row
 *          renders its own highlight because the shell cannot know when an
 *          async page (General reads its settings first) finally paints it.
 *          `SettingsSectionLabel` takes the same anchor for the sections that
 *          are themselves the setting (Provider channels).
 *   label  group title above a card, outside it: 14/20 semibold fg-1.
 */

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

/** Anchor of the row a search hit just revealed (`null` = nothing flashing).
 *  The settings shell owns the state and the scrolling; rows only consult the
 *  context to draw their own ring, which keeps async pages correct — General
 *  renders its rows long after the click, and each row flashes with the value
 *  that is current when it finally mounts. */
const SettingsAnchorFlashContext = createContext<string | null>(null);

export function SettingsAnchorFlashProvider({
  anchor,
  children,
}: {
  anchor: string | null;
  children: ReactNode;
}) {
  return (
    <SettingsAnchorFlashContext.Provider value={anchor}>
      {children}
    </SettingsAnchorFlashContext.Provider>
  );
}

/** Whether the element carrying `anchor` is the row a search just revealed.
 *  Shared by `SettingsRow`, `SettingsSectionLabel` and the pages with their
 *  own row chrome (the CLI engine cards). */
export function useSettingsAnchorFlash(anchor?: string): boolean {
  const flashingAnchor = useContext(SettingsAnchorFlashContext);
  return anchor !== undefined && anchor === flashingAnchor;
}

/** Grouped card: rows divide themselves with inset separators, or not at all
 *  when `flat`. */
export function SettingsCard({
  flat = false,
  className,
  children,
}: {
  flat?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={kx(
        "flex w-full flex-col overflow-hidden rounded-xl border border-line",
        flat
          ? "bg-raised p-1 [&_[data-settings-row]]:rounded-lg [&_[data-settings-row]]:after:hidden"
          : "bg-sheet",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Group title above a card ("Appearance", "Notifications"), outside it.
 *  A heading can carry a search `anchor` of its own: some sections *are* the
 *  setting (Provider channels, Subscription auth) and their rows are user data. */
export function SettingsSectionLabel({
  className,
  anchor,
  children,
}: {
  className?: string;
  /** Search anchor (plain identifier, unique per page). */
  anchor?: string;
  children: ReactNode;
}) {
  const flashing = useSettingsAnchorFlash(anchor);
  return (
    <p
      data-setting-anchor={anchor}
      className={kx(
        "w-full px-1 text-heading text-fg-1",
        flashing && "rounded-md ring-2 ring-inset ring-border-focus-ring",
        className,
      )}
    >
      {children}
    </p>
  );
}

/** Interactive descendants that own their click: a click on them never
 *  doubles as a click on the row's switch. */
const OWN_CLICK =
  "a, button, input, select, textarea, label, summary, [role='button'], [role='switch'], [role='combobox'], [role='menuitem'], [role='option'], [role='slider'], [role='tab'], [contenteditable='true']";

/** The row's switch when the switch is the row's only control: clicking the
 *  row background then toggles it (GNOME HIG boxed list, §5.3). */
function rowSwitch(row: HTMLElement): HTMLButtonElement | null {
  const switches = row.querySelectorAll<HTMLButtonElement>('[role="switch"]');
  if (switches.length !== 1) return null;
  const control = switches[0]!;
  return control.disabled ? null : control;
}

/** One label + control row. Rows separate themselves; the last has no rule. */
export function SettingsRow({
  icon: RowIcon,
  label,
  labelAdornment,
  description,
  anchor,
  children,
}: {
  /** Mark of the setting, in a tile before the label. */
  icon?: IconComponent;
  label: string;
  /** Rendered right after the label text (hint icon, badge, …). */
  labelAdornment?: ReactNode;
  description?: string;
  /** Search anchor (plain identifier, unique per page): the settings search
   *  jumps to this row and flashes it. */
  anchor?: string;
  children?: ReactNode;
}) {
  const flashing = useSettingsAnchorFlash(anchor);
  const rowRef = useRef<HTMLDivElement | null>(null);
  /** Whether the row holds one enabled switch, i.e. the row is clickable.
   *  Read from the DOM after each render: the control is arbitrary children. */
  const [toggles, setToggles] = useState(false);
  useLayoutEffect(() => {
    const next = rowRef.current ? rowSwitch(rowRef.current) !== null : false;
    setToggles((prev) => (prev === next ? prev : next));
  });
  const onRowClick = (event: MouseEvent<HTMLDivElement>) => {
    const row = event.currentTarget;
    const target = event.target as Element;
    if (target !== row && target.closest(OWN_CLICK)) return;
    // A text selection in the description is not a toggle.
    if (window.getSelection?.()?.toString()) return;
    rowSwitch(row)?.click();
  };
  return (
    <div
      ref={rowRef}
      data-settings-row=""
      data-setting-anchor={anchor}
      onClick={onRowClick}
      className={kx(
        "relative flex w-full items-center justify-between gap-4 py-2.5",
        RowIcon ? "min-h-15 px-3" : description ? "min-h-14 px-4" : "min-h-12 px-4",
        // Separator inset 16px from the left, drawn under every row but the last.
        "after:absolute after:right-0 after:bottom-0 after:left-4 after:h-px after:bg-line-subtle last:after:hidden",
        toggles && "cursor-pointer transition-colors duration-(--k-dur-instant) hover:bg-hover",
        // Reveal ring for a search hit: inside the row, so the highlight
        // never bleeds into the neighbouring rows of the card.
        flashing && "ring-2 ring-inset ring-border-focus-ring",
      )}
    >
      {RowIcon && (
        <span className="-mr-0.5 flex size-[34px] shrink-0 items-center justify-center rounded-[10px] bg-hover text-fg-1">
          <RowIcon className="size-4" aria-hidden />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center gap-1.5">
          <p className="text-ui text-fg-1">{label}</p>
          {labelAdornment}
        </div>
        {description && <p className="text-small text-fg-2">{description}</p>}
      </div>
      {children}
    </div>
  );
}

/**
 * Read-only value field: presents the stored value in a quiet well
 * (28px, raised fill, 1px line).
 */
export function SettingsValueField({
  icon: Icon,
  children,
  muted = false,
  className,
}: {
  icon?: IconComponent;
  children: ReactNode;
  /** Secondary text color (e.g. the truncated Device ID). */
  muted?: boolean;
  className?: string;
}) {
  return (
    <div
      className={kx(
        "flex h-7 w-[202px] shrink-0 items-center gap-0.5 rounded-md border border-line bg-raised px-1.5",
        className,
      )}
    >
      {Icon && <Icon className="size-4 shrink-0 text-fg-3" aria-hidden />}
      <span className={kx("truncate pl-1 text-ui", muted ? "text-fg-2" : "text-fg-1")}>
        {children}
      </span>
    </div>
  );
}
