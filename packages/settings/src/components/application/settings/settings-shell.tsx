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
import ArrowLeft from "@thock/ui/icons/arrow-left";
import { FOCUS, HeaderSlotsProvider } from "@thock/ui/components/application/settings/page-kit";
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
import { OpenSettingsPageProvider } from "./settings-nav";
import { SettingsTabs, type SettingsNavTab } from "./settings-tabs";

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
 *   rail      212px on the frame: a 48px header (window drag region) with the
 *             mark and "back to app" (the page's only exit besides Escape,
 *             its Esc keycap shown on hover), the search field, then the menu
 *             entries: 34px rows with a 16px icon, groups apart by a gap and
 *             no headings.
 *   content   an 8px drag gutter on the frame, then the sheet: bg-sheet
 *             inset 8px from the top, right and bottom window edges, 1px
 *             line, 16px corners, no shadow. The page scrolls inside the
 *             sheet on a centred 764px column: the entry's title (text-hero),
 *             the tab bar of an entry that gathers several pages, the page
 *             itself. A page behind another (`subpages`) has its own name as
 *             title, after the arrow that goes back.
 *
 * `page` is always a page key, never an entry: every tab of an entry is a page
 * of its own, so `?page=` links and search hits name the tab directly and the
 * rail lights up the entry that holds it. A click on an entry opens its first
 * page, unless one of its tabs is open.
 *
 * Search renders two lanes. The hit-row lane (`searchEntries`, see
 * `settings-search.ts`) lists the rows *inside* the pages, grouped under the
 * page title with the row's card heading as its second line; choosing one opens
 * that page, scrolls the row into view and flashes it. The title lane filters
 * the entries and their tabs. Escape closes the page (the search box consumes
 * it first to clear the query).
 */

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

/** One rail row recipe: back row and entries render from it, so icon and
 *  label columns stay aligned. */
const RAIL_ROW = "flex h-[34px] items-center gap-2.5 rounded-lg px-2.5 text-left";

/** Rail row fill: neutral pill when selected, one tone step on hover. */
const railRowFill = (selected: boolean) =>
  selected ? "bg-selected font-medium text-fg-1" : "text-fg-1 hover:bg-fg-1/4";

/** Rail icon tone: quiet fg-2, full fg-1 on the selected row. */
const railIconTone = (selected: boolean) => (selected ? "text-fg-1" : "text-fg-2");

/** Page name above a page's search hits: 12px fg-3. */
const RAIL_HEADING = "h-6 items-center truncate px-2.5 text-small text-fg-3";

/** Reading column shared by the content title row and every page body:
 *  centered in the pane so wide windows keep rows compact (label left,
 *  control right) instead of stretching them edge to edge. */
const CONTENT_COLUMN = "mx-auto w-full max-w-[764px]";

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
  /** Pages the entry gathers, shown as tabs at the top; `key` is then the
   *  entry's own id and the pages are the tabs'. */
  tabs?: SettingsNavTab[];
  /** Pages behind the entry's own one, reached from it, from links and from
   *  the search: no tab, but a way back on the title row. */
  subpages?: SettingsNavTab[];
}

export interface SettingsNavGroup {
  id: string;
  items: SettingsNavItem[];
}

/** Pages of one entry: its tabs, or the entry itself. */
const pagesOf = (item: SettingsNavItem): SettingsNavTab[] =>
  item.tabs && item.tabs.length > 0 ? item.tabs : [item];
/** The same, with the ones behind them. */
const allPagesOf = (item: SettingsNavItem): SettingsNavTab[] => [...pagesOf(item), ...(item.subpages ?? [])];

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

/** Rail row: icon + label in one select button. */
function NavButton({
  item,
  selected,
  onSelect,
}: {
  item: Pick<SettingsNavItem, "key" | "label" | "icon">;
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
      <item.icon className={kx("size-4 shrink-0", railIconTone(selected))} aria-hidden />
      <span className="truncate text-ui">{item.label}</span>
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
        "flex w-auto shrink-0 cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-1.5 text-left md:w-full",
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

/** The rail: drag strip, back/search header, then the scrollable entries
 *  with their progressive top fade. */
function SettingsRail({
  ariaLabel,
  customControls,
  trafficLightInset,
  query,
  onQueryChange,
  onClose,
  searching,
  groups,
  titleHits,
  resultGroups,
  page,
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
  groups: SettingsNavGroup[];
  /** Entries and tabs whose name the query matched; `key` is a page. */
  titleHits: SettingsNavItem[];
  /** Rows inside the pages that the query matched, grouped by page. */
  resultGroups: SearchResultGroup[];
  page: string;
  onSelect: (key: string) => void;
  onSelectHit: (hit: SettingsSearchHit) => void;
  railScrolled: boolean;
  onRailScrolled: (scrolled: boolean) => void;
}) {
  const { t } = useTranslation();
  /** Enter opens the top result, whichever lane it is in. */
  const openTopResult = (): boolean => {
    const title = titleHits[0];
    const hit = resultGroups[0]?.hits[0];
    if (title) onSelect(title.key);
    else if (hit) onSelectHit(hit);
    return Boolean(title ?? hit);
  };
  return (
    <nav
      aria-label={ariaLabel}
      className="flex w-full shrink-0 flex-row gap-5 overflow-x-auto bg-frame p-2 md:w-[212px] md:flex-col md:gap-3 md:overflow-x-visible md:p-0 md:pb-2"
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
        <div className="relative hidden px-2.5 md:block">
          <Icon
            name="search"
            className="pointer-events-none absolute top-1/2 left-5.5 -translate-y-1/2 text-fg-3"
          />
          <input
            type="search"
            aria-label={t("common.search")}
            placeholder={t("settings.searchPlaceholder")}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter" && openTopResult()) {
                event.preventDefault();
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
              "h-9 w-full rounded-xl border border-line bg-sheet pr-2 pl-9 text-ui text-fg-1",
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
          className="scrollbar-none contents md:flex md:h-full md:w-full md:flex-col md:gap-3.5 md:overflow-y-auto md:px-2.5"
          onScroll={(e) => onRailScrolled(e.currentTarget.scrollTop > 0)}
        >
          {searching && titleHits.length === 0 && resultGroups.length === 0 ? (
            <span className="hidden px-2.5 text-small text-fg-3 md:block">
              {t("settings.searchEmpty")}
            </span>
          ) : searching ? (
            <>
              {/* Entries and tabs named by the query. */}
              {titleHits.length > 0 && (
                <div className="flex w-auto shrink-0 flex-row gap-1 md:w-full md:flex-col md:gap-px">
                  {titleHits.map((item) => (
                    <NavButton key={item.key} item={item} selected={item.key === page} onSelect={onSelect} />
                  ))}
                </div>
              )}
              {/* Rows inside the pages: the heading is the page name, each
                  hit "row label + its card", which read together as a path. */}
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
            </>
          ) : (
            groups.map((group) => (
              <div
                key={group.id}
                className="flex w-auto shrink-0 flex-row gap-1 md:w-full md:flex-col md:gap-px"
              >
                {group.items.map((item) => {
                  const pages = pagesOf(item);
                  const held = allPagesOf(item);
                  return (
                    <NavButton
                      key={item.key}
                      item={item}
                      selected={held.some((entry) => entry.key === page)}
                      // The open entry keeps its tab; another opens on its first.
                      onSelect={() => {
                        if (!pages.some((entry) => entry.key === page)) onSelect(pages[0]!.key);
                      }}
                    />
                  );
                })}
              </div>
            ))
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
 *  the page header and the scrollable page body on the shared reading
 *  column. */
function SettingsContent({
  page,
  entry,
  onSelectPage,
  titles,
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
  /** Menu entry the page belongs to; undefined for a page outside the menu. */
  entry?: SettingsNavItem;
  onSelectPage: (key: string) => void;
  titles: Record<string, string>;
  renderHeaderActions?: (key: string) => ReactNode;
  renderPage: (key: string) => ReactNode;
  /** Search hit to reveal: object identity is the request token, so choosing
   *  the same hit twice scrolls (and flashes) again. */
  anchorRequest: { anchor: string; activatorAnchor?: string } | null;
  contentScrolled: boolean;
  onContentScrolled: (scrolled: boolean) => void;
}) {
  const { t } = useTranslation();
  /** Set on a page behind the entry's own one. */
  const subpage = entry?.subpages?.find((candidate) => candidate.key === page);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  /** Places on the title row the page itself fills. */
  const [subtitle, setSubtitle] = useState<HTMLElement | null>(null);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const slots = useMemo(() => ({ subtitle, actions }), [subtitle, actions]);
  // Another page starts at its top (before the reveal below scrolls it).
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [page]);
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
          ref={scrollRef}
          className="h-full overflow-y-auto px-4 pb-14 [scrollbar-gutter:stable] md:px-7"
          onScroll={(e) => onContentScrolled(e.currentTarget.scrollTop > 0)}
        >
          <header className={kx(CONTENT_COLUMN, "pt-7 pb-7")}>
            {/* The page fills the two slots (page-kit.tsx). They sit before
                the tabs: what comes and goes never moves the tabs. */}
            <div className="flex min-h-10 min-w-0 flex-wrap items-center gap-x-4 gap-y-3">
              <div className="mr-auto flex min-w-0 items-center">
                {entry && subpage && (
                  <PlainButton
                    aria-label={t("pages.engines.backTo", { name: entry.label })}
                    title={t("pages.engines.backTo", { name: entry.label })}
                    onClick={() => onSelectPage(pagesOf(entry)[0]!.key)}
                    className={kx("mr-2 -ml-2 grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-fg-2 transition-colors hover:bg-hover hover:text-fg-1", FOCUS)}
                  >
                    <ArrowLeft className="size-[18px]" aria-hidden />
                  </PlainButton>
                )}
                <div className="flex min-w-0 items-baseline gap-2.5">
                  <h1 className="min-w-0 truncate text-hero text-fg-1">{subpage?.label ?? entry?.label ?? titles[page] ?? page}</h1>
                  <span ref={setSubtitle} className="shrink-0" />
                </div>
              </div>
              {renderHeaderActions?.(page)}
              <div ref={setActions} className="contents" />
              {entry?.tabs && entry.tabs.length > 1 && !subpage && (
                <SettingsTabs
                  label={entry.label}
                  tabs={entry.tabs}
                  selected={page}
                  onSelect={onSelectPage}
                />
              )}
            </div>
          </header>
          <div className={CONTENT_COLUMN} ref={bodyRef}>
            <OpenSettingsPageProvider value={onSelectPage}>
              <HeaderSlotsProvider value={slots}>
                <SettingsAnchorFlashProvider anchor={flashOn ? anchorRequest?.anchor ?? null : null}>
                  {renderPage(page)}
                </SettingsAnchorFlashProvider>
              </HeaderSlotsProvider>
            </OpenSettingsPageProvider>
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
  const firstItem = groups[0]?.items[0];
  const firstKey = firstItem ? pagesOf(firstItem)[0]!.key : "general";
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

  // Rail search, two lanes: names of entries and tabs (`titleHits`) and rows
  // inside the pages (`resultGroups`, built from `searchEntries`).
  const [query, setQuery] = useState("");
  const searching = query.trim().length > 0;
  // Top fade over the scrolling page so rows dissolve under the title row
  // instead of cutting sharply (same recipe as the medical alerts feed).
  const [contentScrolled, setContentScrolled] = useState(false);
  /** Rail counterpart of contentScrolled: drives the group list's top fade
   *  now that the list scrolls on its own under the fixed header. */
  const [railScrolled, setRailScrolled] = useState(false);
  const items = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const entry = items.find((item) => allPagesOf(item).some((tab) => tab.key === page));

  const titleHits = useMemo<SettingsNavItem[]>(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const matches = (label: string) => label.toLowerCase().includes(needle);
    return items.flatMap((item) => {
      // An entry named by the query opens on its first tab; its tabs are
      // listed only when they are what the query names.
      const own = matches(item.label)
        ? [{ key: pagesOf(item)[0]!.key, label: item.label, icon: item.icon }]
        : [];
      const tabs = [...(item.tabs ?? []), ...(item.subpages ?? [])]
        .filter((tab) => matches(tab.label) && tab.key !== own[0]?.key)
        .map((tab) => ({ key: tab.key, label: tab.label, icon: tab.icon ?? item.icon }));
      return [...own, ...tabs];
    });
  }, [items, query]);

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
    for (const item of items) {
      for (const tab of allPagesOf(item)) {
        const pageHits = byPage.get(tab.key);
        if (!pageHits) continue;
        ordered.push({
          page: tab.key,
          title: titles[tab.key] ?? tab.label,
          icon: tab.icon ?? item.icon,
          hits: pageHits,
        });
      }
    }
    return ordered;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching, query, searchEntries, t, i18n.language, items, titles]);

  /** Row the last search hit revealed; the request token keeps `selectHit`
   *  idempotent per click instead of per anchor value. */
  const [anchorRequest, setAnchorRequest] = useState<{
    anchor: string;
    activatorAnchor?: string;
  } | null>(null);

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
        groups={groups}
        titleHits={titleHits}
        resultGroups={resultGroups}
        page={page}
        onSelect={selectPage}
        onSelectHit={selectHit}
        railScrolled={railScrolled}
        onRailScrolled={setRailScrolled}
      />
      <SettingsContent
        page={page}
        entry={entry}
        onSelectPage={selectPage}
        titles={titles}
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
