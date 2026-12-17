"use client";

import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import ArrowLeft from "lucide-react/dist/esm/icons/arrow-left";
import { SidebarDisclosure } from "@thock/chat/components/application/ai-chat/repo-tree";
import {
  WorkspaceSortableList,
  type RepoDragChrome,
} from "@thock/ui/components/application/ai-chat/workspace-sortable-list";
import { SettingsAnchorFlashProvider } from "@thock/ui/components/application/settings/settings-rows";
import { WindowControls } from "@thock/workbench/components/application/window-controls";
import { needsWindowControls, useTitlebarStyle } from "@thock/workbench/features/settings/titlebar";
import { useWindowButtonLayout } from "@thock/workbench/features/settings/window-chrome";
import { IS_LINUX, IS_MAC, isWeb } from "@thock/ipc/platform";
import { Icon, Kbd, ThockMark, kx } from "@thock/ui/kit/primitives";
import {
  matchSettingsSearch,
  type SettingsSearchEntry,
  type SettingsSearchHit,
} from "../../../features/settings/settings-search";

/**
 * The app-wide fullscreen settings page, opened on the /settings route from
 * the sidebar's "Settings" item. The shell is content-agnostic: nav groups,
 * page titles, and page bodies come in as props so feature code owns the
 * actual settings.
 *
 * Shell layout ("framed sheet", kit/tokens.css; mirrors apps/desktop/src/
 * shell/AppShell.tsx so opening settings does not make anything jump):
 *   root      fixed inset-0, z-100 (dialogs from inside settings portal at
 *             z-110 and still outrank it), fades in on mount. Rendered as a
 *             non-modal <dialog open> so the element carries native dialog
 *             semantics without entering the top layer (a top-layer shell
 *             would cover the z-110 portals). The root is a `k-root`: the
 *             stone frame (bg-frame) with the kit typography.
 *   rail      248px on the frame (same width as the app sidebar), no rule:
 *             a 48px header (window drag region) with the Thock mark and
 *             "back to app" — the page's only exit besides Escape, its Esc
 *             keycap shown on hover — the 32px search field, then the group
 *             list as the rail's only scroll region. Rows are 30px, radius 6,
 *             13px labels with 16px fg-3 icons (fg-1 when selected); the
 *             selected row is a neutral pill (bg-selected). Group headings
 *             are 12px fg-3 with the list's 16px gap above them and none
 *             above the first; a single-page group carries no heading
 *             (SettingsPage leaves its label out).
 *   content   an 8px drag gutter on the frame, then the sheet: bg-sheet
 *             inset 8px from the top, right and bottom window edges, 1px
 *             line, 16px corners, no shadow. The page scrolls inside the
 *             sheet on a centred 680px column: the page title (text-hero),
 *             an optional one-line fg-3 description, the groups below.
 *
 * Rail groups are Codex-style sections: a muted heading over an item list,
 * spaced 24px apart on the md+ rail (list gap 20px + the group's 4px top
 * padding). A group opts into folding with `collapsible` (the CLI management rail
 * and its two buckets) — its heading becomes a toggle whose chevron trails
 * the label, so heading text keeps the rail's left inset (the same column as
 * a static heading) instead of sitting in the item-icon column. The buckets
 * also set `nested`: their gap to the group above drops to 12px so they read
 * as part of CLI management instead of as a new section. Every other group stays
 * static, matching the reference rail. The fold is session-local (no
 * localStorage) and only applies to the md+ vertical rail, which owns the
 * headings; the mobile rail keeps every item. Search renders two lanes and
 * suspends drag-sort — a filtered list has no stable reorder axis. The hit-row
 * lane (`searchEntries`, see `settings-search.ts`) lists the rows *inside* the
 * pages, grouped under the page title with the row's card heading as its
 * second line — General › Desktop pet › Show desktop pet; choosing one opens that page,
 * scrolls the row into view and flashes it. The page-title lane is the plain
 * label filter it always was. Escape
 * closes the page (the search box consumes it first to clear the query).
 */

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

/** One rail row recipe: back row, nav item and sortable row render from it,
 *  so icon and label columns stay aligned (the collapsible heading copies the
 *  same metrics). */
const RAIL_ROW = "flex h-[30px] items-center gap-2 rounded-md px-2 text-left";

/** Rail row fill: neutral pill when selected, one tone step on hover. */
const railRowFill = (selected: boolean) =>
  selected ? "bg-selected text-fg-1" : "text-fg-1 hover:bg-hover";

/** Rail icon tone: quiet fg-3, full fg-1 on the selected row. */
const railIconTone = (selected: boolean) => (selected ? "text-fg-1" : "text-fg-3");

/** Static rail group heading: 12px fg-3. The list's 16px gap is the space
 *  above it, and the first group starts flush under the search field. */
const RAIL_HEADING = "h-6 items-center truncate px-2 text-small text-fg-3";

/** Reading column shared by the content title row and every page body:
 *  centered in the pane so wide windows keep rows compact (label left,
 *  control right) instead of stretching them edge to edge. */
const CONTENT_COLUMN = "mx-auto w-full max-w-[680px]";

/** Search-hit reveal: how long the target row keeps its ring once it is on
 *  screen, and how long the shell waits for a page to paint it — General only
 *  renders its rows after its settings read lands, so a click usually reveals
 *  a row that does not exist yet. */
const ANCHOR_FLASH_MS = 1200;
const ANCHOR_WAIT_MS = 3000;

/** Reveal scroll: jump in place when the user asked for reduced motion. */
function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Default for a shell that was handed no index (tests, future pages). */
const NO_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [];

export interface SettingsNavItem {
  key: string;
  label: string;
  icon: IconComponent;
  /** Disabled entry (a CLI the user turned off): grayed icon and label. */
  disabled?: boolean;
}

export interface SettingsNavGroup {
  /** Stable id used as the rail key; falls back to the label (localized —
   *  unstable across languages). */
  id?: string;
  /** Muted section heading; omit for an unlabeled group. */
  label?: string;
  /** Foldable rail section: the heading becomes a chevron toggle and the
   *  item list folds away on the md+ vertical rail. */
  collapsible?: boolean;
  /** Sub-section of the group above (the CLI management buckets): the md+ rail
   *  tightens the gap above it (12px instead of the 24px section gap) so it
   *  reads as part of that group. A nested group can never be the rail's
   *  first row. */
  nested?: boolean;
  /** Initial state of a collapsible group the user hasn't toggled yet
   *  (default: folded). */
  defaultExpanded?: boolean;
  /** Optional controlled fold state, persisted by the caller; the group still
   *  expands while the current page is in it, until the user folds it by hand
   *  during this visit. */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** When set, the group's items render as a drag-sortable list (the item
   *  icon becomes the grip, md+ vertical rail only) and a drop reports the
   *  new key order. */
  onReorderItems?: (orderedKeys: string[]) => void;
  /** aria-label/title for the drag grip; required with onReorderItems. */
  dragHandleLabel?: string;
  items: SettingsNavItem[];
}

export interface SettingsShellProps {
  /** Called by the rail's "Back to app" row and the Escape key. */
  onClose: () => void;
  /** Page selected when the shell mounts (the ?page= deep link). A deep
   *  link that changes while the shell is open remounts it via a key at the
   *  call site, so the shell treats this as mount-time state only. */
  defaultPage?: string;
  /** Rail/dialog label (visible title row uses the page title). */
  ariaLabel: string;
  groups: SettingsNavGroup[];
  titles: Record<string, string>;
  renderPage: (key: string) => ReactNode;
  /** Optional per-page action cluster rendered next to the title (e.g. the
   *  CLI management docs/version/update controls). */
  renderHeaderActions?: (key: string) => ReactNode;
  /** Optional one-line grey description under a page title, by page key. */
  descriptions?: Record<string, string>;
  /** Declarative index of the rows inside the pages (`settings-search.ts`).
   *  The shell owns the matching and the rendering so the index stays plain
   *  data; a page without entries is searchable by title only. */
  searchEntries?: readonly SettingsSearchEntry[];
}

/** One page's search hits, rendered as a rail group: the page title is the
 *  heading and every hit a two-line row (label over its card heading), so the
 *  result reads as the path General › Desktop pet › Show desktop pet. */
interface SearchResultGroup {
  page: string;
  title: string;
  icon?: IconComponent;
  hits: SettingsSearchHit[];
}

/** Plain rail row: icon + label in one select button. */
function NavButton({
  item,
  selected,
  onSelect,
}: {
  item: SettingsNavItem;
  selected: boolean;
  onSelect: (key: string) => void;
}) {
  return (
    <PlainButton
      aria-current={selected ? "page" : undefined}
      onClick={() => onSelect(item.key)}
      className={kx(
        RAIL_ROW,
        "w-auto shrink-0 cursor-pointer md:w-full",
        "transition-colors duration-(--k-dur-instant)",
        railRowFill(selected),
      )}
    >
      <span className={kx("flex shrink-0", item.disabled && "opacity-50 grayscale")}>
        <item.icon className={kx("size-4", railIconTone(selected))} aria-hidden />
      </span>
      <span className={kx("truncate text-ui", item.disabled && "text-fg-3")}>
        {item.label}
      </span>
    </PlainButton>
  );
}

/** One search hit: the row label over the card heading it sits under (the page
 *  name is the group heading above), so the result reads as a path. */
function SearchHitRow({
  hit,
  icon: HitIcon,
  onSelect,
}: {
  hit: SettingsSearchHit;
  icon?: IconComponent;
  onSelect: (hit: SettingsSearchHit) => void;
}) {
  return (
    <PlainButton
      onClick={() => onSelect(hit)}
      className={kx(
        "flex w-auto shrink-0 cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left md:w-full",
        "transition-colors duration-(--k-dur-instant) hover:bg-hover",
      )}
    >
      <span className="flex shrink-0 pt-0.5">
        {HitIcon && <HitIcon className="size-4 text-fg-3" aria-hidden />}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-ui text-fg-1">
          {hit.label}
        </span>
        <span className="truncate text-small text-fg-3">
          {hit.section}
        </span>
      </span>
    </PlainButton>
  );
}

/**
 * Drag-sortable rail group (WorkspaceSortableList, same grip pattern as the
 * CLI channel rows): the item icon is the grip. Two sibling buttons — a
 * nested grip inside the select button would be invalid HTML. The grip only
 * exists on the md+ vertical rail; the horizontal mobile rail keeps a
 * static icon because the reorder axis is vertical.
 */
function SortableNavItems({
  group,
  page,
  collapsed = false,
  onSelect,
}: {
  group: SettingsNavGroup;
  page: string;
  /** Folded on the md+ rail; the mobile rail keeps the list either way. */
  collapsed?: boolean;
  onSelect: (key: string) => void;
}) {
  const sortableItems = useMemo(
    () => group.items.map((item) => ({ id: item.key, item })),
    [group.items],
  );
  return (
    <WorkspaceSortableList
      items={sortableItems}
      onReorder={(orderedKeys) => group.onReorderItems?.(orderedKeys)}
      className={kx(
        "flex w-auto flex-row gap-1 md:w-full md:flex-col md:gap-0",
        collapsed && "md:hidden",
      )}
      renderItem={({ item }, drag: RepoDragChrome | null) => {
        const selected = item.key === page;
        if (!drag?.dragHandleProps) {
          return (
            <NavButton item={item} selected={selected} onSelect={onSelect} />
          );
        }
        return (
          <div
            className={kx(
              RAIL_ROW,
              "w-full transition-colors duration-(--k-dur-instant)",
              railRowFill(selected),
            )}
          >
            <PlainButton
              aria-label={group.dragHandleLabel}
              title={group.dragHandleLabel}
              {...drag.dragHandleProps}
              onClick={(event) => event.stopPropagation()}
              className="hidden shrink-0 cursor-grab touch-none rounded-sm md:flex"
            >
              <item.icon className={kx("size-4 shrink-0", railIconTone(selected))} aria-hidden />
            </PlainButton>
            <PlainButton
              aria-current={selected ? "page" : undefined}
              onClick={() => onSelect(item.key)}
              className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm text-left"
            >
              <item.icon className={kx("size-4 shrink-0 md:hidden", railIconTone(selected))} aria-hidden />
              <span className="truncate text-ui">
                {item.label}
              </span>
            </PlainButton>
          </div>
        );
      }}
    />
  );
}

/** Expanded state for one rail group: explicit user fold state wins, then
 *  the group default, then "the current page lives here" (so a deep link
 *  never lands in a folded group). A persisted (controlled) fold yields to
 *  the current page too, since it outlives the deep-link remount that
 *  clears `expandedGroups`. An active search expands everything. */
function isRailGroupExpanded(
  group: SettingsNavGroup,
  groupKey: string,
  page: string,
  searching: boolean,
  expandedGroups: Record<string, boolean>,
): boolean {
  if (!group.collapsible || searching) return true;
  const explicit = expandedGroups[groupKey];
  if (explicit !== undefined) return explicit;
  if (group.expanded !== undefined) {
    return group.expanded || group.items.some((item) => item.key === page);
  }
  if (group.defaultExpanded) return true;
  return group.items.some((item) => item.key === page);
}

/** One rail section: heading (static or fold toggle) plus item list. */
function RailGroupSection({
  group,
  groupIndex,
  page,
  searching,
  expandedGroups,
  onToggleGroup,
  onSelect,
}: {
  group: SettingsNavGroup;
  groupIndex: number;
  page: string;
  searching: boolean;
  expandedGroups: Record<string, boolean>;
  onToggleGroup: (key: string, nextExpanded: boolean) => void;
  onSelect: (key: string) => void;
}) {
  const groupKey = group.id ?? group.label ?? String(groupIndex);
  // Folded is the default for a collapsible group; an active search opens
  // matches so none stay hidden behind a chevron. A page reached inside a
  // folded group (deep link, probe landing later) unfolds that group —
  // unless the user folded it by hand, which stores an explicit `false`.
  const expanded = isRailGroupExpanded(group, groupKey, page, searching, expandedGroups);
  return (
    <div
      className={kx(
        "flex w-auto shrink-0 flex-row gap-1.5 md:w-full md:flex-col md:gap-0.5",
        // Pull a nested bucket 12px up into the gap above it; index 0 keeps
        // the container's own edge (a search can promote a bucket to the
        // first visible row).
        group.nested && groupIndex > 0 && "md:-mt-3",
      )}
    >
      {/* Section heading (Codex style): muted label on the rail's left
          inset, aligned with a static heading. A collapsible group turns
          the heading row into a toggle whose chevron trails the label; the
          rest stay static. */}
      {group.label &&
        (group.collapsible ? (
          <PlainButton
            aria-expanded={expanded}
            onClick={() => {
              if (searching && group.onExpandedChange) return;
              onToggleGroup(groupKey, !expanded);
              group.onExpandedChange?.(!expanded);
            }}
            className={kx(
              "hidden h-6 w-auto shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-left md:flex md:w-full",
              "transition-colors duration-(--k-dur-instant) hover:bg-hover",
            )}
          >
            <span className="min-w-0 flex-1 truncate text-small text-fg-3">
              {group.label}
            </span>
            <Icon
              name="expand"
              size="inline"
              className={kx(
                "text-fg-3 transition-transform duration-150",
                expanded && "rotate-90",
              )}
            />
          </PlainButton>
        ) : (
          <span className={kx("hidden md:flex", RAIL_HEADING)}>
            {group.label}
          </span>
        ))}
      {group.onExpandedChange ? (
        <>
          <div className="flex flex-row gap-1 md:hidden">
            {group.items.map((item) => (
              <NavButton key={item.key} item={item} selected={item.key === page} onSelect={onSelect} />
            ))}
          </div>
          <div className="hidden md:block" data-settings-plugin-items>
            <SidebarDisclosure expanded={expanded} keepMounted>
              {group.onReorderItems && !searching ? (
                <SortableNavItems group={group} page={page} onSelect={onSelect} />
              ) : group.items.map((item) => (
                <NavButton key={item.key} item={item} selected={item.key === page} onSelect={onSelect} />
              ))}
            </SidebarDisclosure>
          </div>
        </>
      ) : group.onReorderItems && !searching ? (
        <SortableNavItems
          group={group}
          page={page}
          collapsed={!expanded}
          onSelect={onSelect}
        />
      ) : (
        <div
          className={kx(
            "flex w-auto flex-row gap-1 md:w-full md:flex-col md:gap-0",
            !expanded && "md:hidden",
          )}
        >
          {group.items.map((item) => (
            <NavButton
              key={item.key}
              item={item}
              selected={item.key === page}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** The rail: drag strip, back/search header, then the scrollable group
 *  list with its progressive top fade. */
function SettingsRail({
  ariaLabel,
  customControls,
  trafficLightInset,
  query,
  onQueryChange,
  onClose,
  searching,
  visibleGroups,
  resultGroups,
  page,
  expandedGroups,
  onToggleGroup,
  onSelect,
  onSelectHit,
  railScrolled,
  onRailScrolled,
}: {
  ariaLabel: string;
  customControls: boolean;
  trafficLightInset: boolean;
  query: string;
  onQueryChange: (value: string) => void;
  onClose: () => void;
  searching: boolean;
  visibleGroups: SettingsNavGroup[];
  /** Rows inside the pages that the query matched, grouped by page. */
  resultGroups: SearchResultGroup[];
  page: string;
  expandedGroups: Record<string, boolean>;
  onToggleGroup: (key: string, nextExpanded: boolean) => void;
  onSelect: (key: string) => void;
  onSelectHit: (hit: SettingsSearchHit) => void;
  railScrolled: boolean;
  onRailScrolled: (scrolled: boolean) => void;
}) {
  const { t } = useTranslation();
  /** Enter opens the top result: the label lane and the hit lane both put
   *  their best match first, the hit lane because it leads the rail. */
  const firstHit = resultGroups[0]?.hits[0] ?? null;
  return (
    <nav
      aria-label={ariaLabel}
      className="flex w-full shrink-0 flex-row gap-5 overflow-x-auto bg-frame p-2 md:w-[248px] md:flex-col md:gap-3 md:overflow-x-visible md:p-0 md:pb-2"
    >
      {/* Window drag strip for the overlay titlebar: clears the floating
          macOS traffic lights (or draws the custom controls: Windows
          mac-style, or the Linux buttons the desktop puts on the left) so
          the header never sits under them. Blank spots drag the window. */}
      {trafficLightInset && (
        <div
          data-tauri-drag-region="deep"
          className="hidden h-7 w-full shrink-0 items-center md:flex md:-mb-3"
        >
          {customControls && <WindowControls side="left" className="pl-2" />}
        </div>
      )}
      {/* Header (same 48px row as the app sidebar's, Thock mark on the same
          spot) with "back to app" — the page's only exit besides Escape —
          then the search field. The header row is the rail's window drag
          region; on the narrow horizontal rail only the back row stays. */}
      <div className="flex shrink-0 md:w-full md:flex-col md:gap-1">
        <div
          data-tauri-drag-region="deep"
          className="flex shrink-0 items-center gap-2 md:h-12 md:pr-2 md:pl-3.5"
        >
          <span className="hidden md:inline-flex">
            <ThockMark />
          </span>
          <PlainButton
            onClick={onClose}
            title={`${t("settings.backToApp")} · Esc`}
            className={kx(
              RAIL_ROW,
              "group min-w-0 cursor-pointer text-fg-2 transition-colors duration-(--k-dur-instant) hover:bg-hover hover:text-fg-1",
            )}
          >
            <ArrowLeft className="size-4 shrink-0" aria-hidden />
            <span className="truncate text-ui">{t("settings.backToApp")}</span>
            {/* Keycap hint only on hover/focus: the rail stays quiet at rest. */}
            <Kbd className="opacity-0 transition-opacity duration-(--k-dur-instant) group-hover:opacity-100 group-focus-visible:opacity-100">
              Esc
            </Kbd>
          </PlainButton>
        </div>
        <div className="relative hidden px-2 md:block">
          <Icon
            name="search"
            className="pointer-events-none absolute top-1/2 left-4.5 -translate-y-1/2 text-fg-3"
          />
          <input
            type="search"
            aria-label={t("common.search")}
            placeholder={t("settings.searchPlaceholder")}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter" && firstHit) {
                event.preventDefault();
                onSelectHit(firstHit);
                return;
              }
              if (event.key === "Escape") {
                // Escape clears a query first and only closes the page when
                // the box is empty; stopping it here keeps the window
                // listener from closing settings on a clearing Escape.
                event.preventDefault();
                event.stopPropagation();
                if (query) onQueryChange("");
                else onClose();
              }
            }}
            className={kx(
              "h-8 w-full rounded-md border border-line bg-sheet pr-2 pl-8 text-ui text-fg-1",
              "transition-colors duration-(--k-dur-instant) placeholder:text-fg-3 hover:border-line-strong",
              "[&::-webkit-search-cancel-button]:hidden",
            )}
          />
        </div>
      </div>

      {/* Group list — the rail's only scroll region on md+, so back/search
          stay fixed. `contents` on mobile keeps the groups as direct flex
          children of the horizontal-scrolling nav. */}
      <div className="contents md:relative md:min-h-0 md:flex-1">
        <div
          className="scrollbar-none contents md:flex md:h-full md:w-full md:flex-col md:gap-4 md:overflow-y-auto md:px-2"
          onScroll={(e) => onRailScrolled(e.currentTarget.scrollTop > 0)}
        >
          {searching && visibleGroups.length === 0 && resultGroups.length === 0 ? (
            <span className="hidden px-2 text-small text-fg-3 md:block">
              {t("settings.searchEmpty")}
            </span>
          ) : (
            <>
              {/* Hit rows (rows inside the pages): the group heading is the page name,
                  each row's two lines are "row label + its card", which read
                  together as the path General › Desktop pet › Show desktop pet. */}
              {resultGroups.map((group) => (
                <div
                  key={group.page}
                  className="flex w-auto shrink-0 flex-row gap-1.5 md:w-full md:flex-col md:gap-0.5"
                >
                  <span className={kx("hidden md:flex", RAIL_HEADING)}>
                    {group.title}
                  </span>
                  <div className="flex w-auto flex-row gap-1 md:w-full md:flex-col md:gap-0">
                    {group.hits.map((hit) => (
                      <SearchHitRow
                        key={hit.entry.anchor}
                        hit={hit}
                        icon={group.icon}
                        onSelect={onSelectHit}
                      />
                    ))}
                  </div>
                </div>
              ))}
              {/* Page-title lane: when the query matches a page name, rows are still
                  listed under their original groups. */}
              {visibleGroups.map((group, groupIndex) => (
                <RailGroupSection
                  key={group.id ?? group.label ?? groupIndex}
                  group={group}
                  groupIndex={groupIndex}
                  page={page}
                  searching={searching}
                  expandedGroups={expandedGroups}
                  onToggleGroup={onToggleGroup}
                  onSelect={onSelect}
                />
              ))}
            </>
          )}
        </div>
        {/* Top fade: rows dissolve under the fixed header instead of
            hard-cutting once the list scrolls. */}
        <div
          aria-hidden
          className={kx(
            "pointer-events-none absolute inset-x-0 top-0 hidden h-6 bg-linear-to-b from-frame to-transparent md:block",
            "transition-opacity duration-200 ease-out",
            railScrolled ? "opacity-100" : "opacity-0",
          )}
        />
      </div>
    </nav>
  );
}

/** The content pane: an 8px drag gutter on the frame, then the sheet with
 *  the page header (title + optional one-line description) and the
 *  scrollable page body on the shared reading column. */
function SettingsContent({
  page,
  titles,
  descriptions,
  renderHeaderActions,
  renderPage,
  anchorRequest,
  contentScrolled,
  onContentScrolled,
  rightControls,
}: {
  /** Linux: the desktop puts window buttons on the right; they sit in the
   *  top gutter, at the same spot as in the main window's top bar. */
  rightControls: boolean;
  page: string;
  titles: Record<string, string>;
  descriptions?: Record<string, string>;
  renderHeaderActions?: (key: string) => ReactNode;
  renderPage: (key: string) => ReactNode;
  /** Search hit to reveal: object identity is the request token, so choosing
   *  the same hit twice scrolls (and flashes) again. */
  anchorRequest: { anchor: string; activatorAnchor?: string } | null;
  contentScrolled: boolean;
  onContentScrolled: (scrolled: boolean) => void;
}) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  /** Whether the request's anchor is currently flashing. A transient
   *  timer-driven flag, not a copy of the anchor prop: the anchor itself is
   *  read from `anchorRequest` when rendering the provider, so no prop value
   *  is stored and nothing survives a request change. */
  const [flashOn, setFlashOn] = useState(false);

  useEffect(() => {
    const request = anchorRequest;
    if (!request) return;
    const container = bodyRef.current;
    if (!container) return;
    const { anchor } = request;
    setFlashOn(false);
    let activated = false;
    let flashTimer: number | undefined;
    let waitTimer: number | undefined;
    let observer: MutationObserver | undefined;
    const find = (target: string) =>
      container.querySelector<HTMLElement>(
        `[data-setting-anchor="${target}"]`,
      );
    const reveal = () => {
      // Open the declared activator once — a pane tab or a collapsed card the
      // row lives behind. It may be the target itself (a settings-page tab the
      // hit names): selecting it is what makes that landing meaningful. A tab
      // that already reports itself selected is never clicked again (that
      // would close it).
      const opener = request.activatorAnchor
        ? find(request.activatorAnchor)
        : null;
      const alreadyOpen = (el: HTMLElement) =>
        el.getAttribute("aria-pressed") === "true" ||
        el.getAttribute("aria-expanded") === "true";
      if (opener && !activated && !alreadyOpen(opener)) {
        activated = true;
        opener.click();
      }
      const target = find(anchor);
      if (!target) return false;
      target.scrollIntoView?.({
        block: "center",
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
      setFlashOn(true);
      flashTimer = window.setTimeout(
        () => setFlashOn(false),
        ANCHOR_FLASH_MS,
      );
      return true;
    };
    if (!reveal()) {
      // The page is still loading its data (General paints its rows once the
      // settings read lands): wait for the row to mount, reveal it once, and
      // give up on a page that never renders the anchor.
      observer = new MutationObserver(() => {
        if (reveal()) observer?.disconnect();
      });
      observer.observe(container, { childList: true, subtree: true });
      waitTimer = window.setTimeout(() => observer?.disconnect(), ANCHOR_WAIT_MS);
    }
    return () => {
      observer?.disconnect();
      window.clearTimeout(flashTimer);
      window.clearTimeout(waitTimer);
    };
  }, [anchorRequest]);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* 8px frame gutter above the sheet, the same inset as its right and
          bottom edges; it is a window drag region too ("deep": blank spots
          drag, Tauri toggles maximize on double-click). The exit lives in
          the rail ("Back to app") and on Escape. */}
      <div
        data-tauri-drag-region="deep"
        className={kx(
          "shrink-0 select-none",
          rightControls ? "flex h-11 items-center justify-end pr-3" : "h-2",
        )}
      >
        {rightControls && <WindowControls side="right" />}
      </div>
      {/* The sheet: inset 8px from the window's top, right and bottom edges. */}
      <div className="relative mr-2 mb-2 ml-2 min-h-0 flex-1 overflow-hidden rounded-[var(--k-radius-sheet)] border border-line bg-sheet md:ml-0">
        <div
          className="h-full overflow-y-auto px-4 pb-10 md:px-8"
          onScroll={(e) => onContentScrolled(e.currentTarget.scrollTop > 0)}
        >
          <header className={kx(CONTENT_COLUMN, "flex min-w-0 flex-col gap-1 pt-6 pb-6 md:pt-10")}>
            <div className="flex min-w-0 items-center gap-3">
              <h1 className="min-w-0 truncate text-hero text-fg-1">{titles[page] ?? page}</h1>
              {renderHeaderActions?.(page)}
            </div>
            {descriptions?.[page] && (
              <p className="text-ui text-fg-3">{descriptions[page]}</p>
            )}
          </header>
          <div className={CONTENT_COLUMN} ref={bodyRef}>
            <SettingsAnchorFlashProvider anchor={flashOn ? anchorRequest?.anchor ?? null : null}>
              {renderPage(page)}
            </SettingsAnchorFlashProvider>
          </div>
        </div>
        {/* Top fade once the page is scrolled, so content dissolves under the
            sheet's edge instead of hard-cutting. */}
        <div
          aria-hidden
          className={kx(
            "pointer-events-none absolute inset-x-0 top-0 h-6 bg-linear-to-b from-sheet to-transparent",
            "transition-opacity duration-200 ease-out",
            contentScrolled ? "opacity-100" : "opacity-0",
          )}
        />
      </div>
    </div>
  );
}

export function SettingsShell({
  onClose,
  defaultPage,
  ariaLabel,
  groups,
  titles,
  renderPage,
  renderHeaderActions,
  descriptions,
  searchEntries = NO_SEARCH_ENTRIES,
}: SettingsShellProps) {
  // macOS Overlay titlebar: the system traffic lights float over the
  // rail's top-left; Windows mac-style mode draws its own controls instead.
  // Both need the rail's first content row pushed below them.
  const titlebarStyle = useTitlebarStyle();
  const customControls = needsWindowControls(titlebarStyle);
  // Linux: the buttons go where the desktop's layout puts them, as in the
  // main window: left ones over the rail, right ones in the top-right gutter.
  const linuxControls = IS_LINUX && !isWeb;
  const buttonLayout = useWindowButtonLayout();
  const trafficLightInset = IS_MAC || (linuxControls ? buttonLayout.left.length > 0 : customControls);
  const rightControls = linuxControls && buttonLayout.right.length > 0;
  const { t, i18n } = useTranslation();
  const firstKey = groups[0]?.items[0]?.key ?? "general";
  /** Page selected on mount (the ?page= deep link), General otherwise. */
  const openPage = defaultPage ?? firstKey;
  const [page, setPage] = useState<string>(openPage);

  // Escape returns to the app; the search input stops propagation first so
  // a query-cleared Escape never closes the page.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // A menu or dialog above the page has already used this Escape.
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // Fade in on mount; no exit transition (the route unmounts immediately).
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(id);
  }, []);

  // Rail search, two lanes: rows inside the pages (`resultGroups`, built
  // below from `searchEntries`) and page titles (the label filter below,
  // groups keep their headings as context and empty buckets drop entirely).
  const [query, setQuery] = useState("");
  const searching = query.trim().length > 0;
  /** Fold state of collapsible groups, keyed by group id; session-local, so
   *  reopening settings starts from each group's default again. */
  const [expandedGroups, setExpandedGroups] = useState<
    Record<string, boolean>
  >({});
  // Top fade over the scrolling page so rows dissolve under the title row
  // instead of cutting sharply (same recipe as the medical alerts feed).
  const [contentScrolled, setContentScrolled] = useState(false);
  /** Rail counterpart of contentScrolled: drives the group list's top fade
   *  now that the list scrolls on its own under the fixed header. */
  const [railScrolled, setRailScrolled] = useState(false);
  const visibleGroups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return groups;
    return groups.flatMap((group) => {
      const items = group.items.filter((item) =>
        item.label.toLowerCase().includes(needle),
      );
      return items.length > 0 ? [{ ...group, items }] : [];
    });
  }, [groups, query]);

  /** Page key → its rail icon, so a hit row shows the page's own mark. */
  const iconByPage = useMemo(() => {
    const map = new Map<string, SettingsNavItem["icon"]>();
    for (const group of groups) {
      for (const item of group.items) map.set(item.key, item.icon);
    }
    return map;
  }, [groups]);

  /** Rows *inside* the pages matching the query, grouped by page in rail
   *  order (the shell owns the matching so `searchEntries` stays data —
   *  `settings-search.ts` documents the index). Pages are only listed when
   *  the rail knows them: a page whose title the rail cannot render must not
   *  produce a hit that opens nowhere. */
  const resultGroups = useMemo(() => {
    if (!searching) return [];
    const hits = matchSettingsSearch(searchEntries, query, t);
    if (hits.length === 0) return [];
    const byPage = new Map<string, SettingsSearchHit[]>();
    for (const hit of hits) {
      const bucket = byPage.get(hit.entry.page);
      if (bucket) bucket.push(hit);
      else byPage.set(hit.entry.page, [hit]);
    }
    const ordered: SearchResultGroup[] = [];
    for (const group of groups) {
      for (const item of group.items) {
        const pageHits = byPage.get(item.key);
        if (!pageHits) continue;
        ordered.push({
          page: item.key,
          title: titles[item.key] ?? item.label,
          icon: iconByPage.get(item.key),
          hits: pageHits,
        });
      }
    }
    return ordered;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching, query, searchEntries, t, i18n.language, groups, titles, iconByPage]);

  /** Row the last search hit revealed; the request token keeps `selectHit`
   *  idempotent per click instead of per anchor value. */
  const [anchorRequest, setAnchorRequest] = useState<{
    anchor: string;
    activatorAnchor?: string;
  } | null>(null);

  // A page reached inside a folded group (deep link, page change) unfolds
  // that group so the selected row is never hidden; the fold stays
  // user-owned, so an explicit fold is never re-opened. Computed during
  // render in RailGroupSection instead of mirrored into state by an effect.

  const toggleGroup = useCallback(
    (groupKey: string, nextExpanded: boolean) => {
      setExpandedGroups((prev) => ({ ...prev, [groupKey]: nextExpanded }));
    },
    [],
  );
  const selectPage = useCallback((key: string) => {
    setPage(key);
    setContentScrolled(false);
    // A plain rail click ends any search reveal still in flight.
    setAnchorRequest(null);
  }, []);
  /** Open the page a search hit lives on and reveal that row. The query stays
   *  in the box (the rail keeps the results up, so the next hit is one click
   *  away); the page title row already names where the jump landed. */
  const selectHit = useCallback((hit: SettingsSearchHit) => {
    setPage(hit.entry.page);
    setContentScrolled(false);
    setAnchorRequest({
      anchor: hit.entry.anchor,
      activatorAnchor: hit.entry.activatorAnchor,
    });
  }, []);

  return (
    <dialog
      open
      aria-label={ariaLabel}
      className={kx(
        "k-root fixed inset-0 z-100 m-0 flex h-full max-h-none w-full max-w-none flex-col border-0 bg-frame p-0 text-fg-1 md:flex-row",
        "transition-opacity duration-200 ease-out",
        entered ? "opacity-100" : "opacity-0",
      )}
    >
      <SettingsRail
        ariaLabel={ariaLabel}
        customControls={customControls}
        trafficLightInset={trafficLightInset}
        query={query}
        onQueryChange={setQuery}
        onClose={onClose}
        searching={searching}
        visibleGroups={visibleGroups}
        resultGroups={resultGroups}
        page={page}
        expandedGroups={expandedGroups}
        onToggleGroup={toggleGroup}
        onSelect={selectPage}
        onSelectHit={selectHit}
        railScrolled={railScrolled}
        onRailScrolled={setRailScrolled}
      />
      <SettingsContent
        page={page}
        titles={titles}
        descriptions={descriptions}
        renderHeaderActions={renderHeaderActions}
        renderPage={renderPage}
        anchorRequest={anchorRequest}
        contentScrolled={contentScrolled}
        onContentScrolled={setContentScrolled}
        rightControls={rightControls}
      />
    </dialog>
  );
}
