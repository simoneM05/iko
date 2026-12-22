"use client";

import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useMemo, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import Search from "lucide-react/dist/esm/icons/search";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import type { AiChatRepo } from "./sidebar-types";
import { cx } from "@thock/ui/utils/cx";
import type { MessageSearchHit } from "@thock/ipc";
import { sessionTitle } from "@thock/ipc/session-title";
import { ownerOf } from "../../../features/chat/session-owner";
import { MESSAGE_SEARCH_MIN_CHARS, useMessageSearch, type MessageSearchStats } from "../../../features/chat/use-message-search";
import { relativeTime } from "@thock/i18n/relative-time";
import { formatSearchDuration } from "./session-search-format";
import { Chip } from "@thock/ui/components/base/chips/chip";
import { PaletteDialog } from "@thock/ui/components/palette-dialog";

/** Hard cap on listed rows: the palette is a jumper, not a browser. */
const MAX_RESULTS = 50;
/** Stable empties: lane filters reuse them so an unchanged list keeps its
 *  identity across renders instead of allocating a fresh array. */
const EMPTY_MATCHES: SessionMatch[] = [];
const EMPTY_HITS: MessageSearchHit[] = [];

interface SessionMatch {
  id: string;
  label: string;
  engine?: string;
  /** Relative-time chip (e.g. "34m"), same string the sidebar shows. */
  time: string;
  workspace: string;
}

/** "repo · api": the project as the sidebar names it, then the subfolder. */
const placeLabel = (project: string, folder: string | undefined) => (folder ? `${project} · ${folder}` : project);

/** Search box, lane chips and the content-lane stats strip. Kept out of the
 *  palette body so the modal reads as layout + navigation. */
function PaletteHeader({
  query,
  onQueryChange,
  filtersLive,
  showTitle,
  showContent,
  onToggleLane,
  contentLoading,
  contentFailed,
  contentStats,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  filtersLive: boolean;
  showTitle: boolean;
  showContent: boolean;
  onToggleLane: (lane: "title" | "content") => void;
  contentLoading: boolean;
  contentFailed: boolean;
  contentStats: MessageSearchStats | null;
}) {
  const { t } = useTranslation();
  // Content-lane status line under the input box. Running / failed / stats
  // share one fixed row, so results never jump when it changes state.
  const statsLine = contentLoading
    ? t("chat.searchStatsLoading")
    : contentFailed
      ? t("chat.searchStatsFailed")
      : contentStats
        ? t("chat.searchStats", {
            time: formatSearchDuration(contentStats.elapsedUs),
            total: contentStats.totalMessages.toLocaleString(),
          })
        : "";
  return (
    <>
      <div className="flex items-center gap-2 border-b border-separator-border px-3">
        <Search className="size-4 shrink-0 text-foreground-icon-tertiary" aria-hidden />
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={t("chat.searchSessions")}
          aria-label={t("chat.searchSessions")}
          className="palette-search-field h-11 w-full bg-transparent text-body-medium text-text-primary outline-none placeholder:text-text-placeholder"
        />
        {filtersLive && (
          <div className="flex shrink-0 items-center gap-1">
            {(
              [
                { key: "title", label: t("chat.searchScopeTitle"), on: showTitle },
                { key: "content", label: t("chat.searchScopeContent"), on: showContent },
              ] as const
            ).map((chip) => (
              <Chip key={chip.key} selected={chip.on} onClick={() => onToggleLane(chip.key)}>
                {chip.label}
              </Chip>
            ))}
          </div>
        )}
      </div>
      {filtersLive && showContent && (
        <div
          role="status"
          className={cx(
            "border-b border-separator-border px-3 py-1.5 text-caption-1-medium",
            contentFailed ? "text-text-error-primary" : "text-text-tertiary",
          )}
        >
          {statsLine}
        </div>
      )}
    </>
  );
}


/**
 * Session quick-search palette (sidebar strip icon / ⌘L). Two lanes: title
 * matches are instant and local; message-content hits come from the
 * backend's FTS5 trigram index (debounced, stale responses dropped by a
 * request counter). A stats strip under the input reports the backend
 * query's own wall time and the indexed-message corpus it ran against.
 * The Title / Content chips are inclusive lane filters — both pressed shows both
 * lanes, un-pressing one narrows to the other. Empty query lists the most
 * recent sessions in sidebar order. Enter/click jumps to the session; Esc
 * or a backdrop press closes.
 *
 * Shares its dialog and key navigation with the ⌘K palette (PaletteDialog).
 */
export function SessionSearchPalette({
  open,
  repos,
  onClose,
  onThreadSelect,
}: {
  open: boolean;
  /** Every workspace (sections already flattened by the caller). */
  repos: AiChatRepo[];
  onClose: () => void;
  onThreadSelect?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  // Lane filters (Title / Content). Both on is the default: title matches first,
  // then content hits.
  const [showTitle, setShowTitle] = useState(true);
  const [showContent, setShowContent] = useState(true);
  const trimmedQuery = query.trim();
  const {
    hits: contentHits,
    pending: contentPending,
    stats: contentStats,
    loading: contentLoading,
    failed: contentFailed,
  } = useMessageSearch(open && showContent, trimmedQuery);

  const listRef = useRef<HTMLDivElement>(null);

  const titleMatches = useMemo<SessionMatch[]>(() => {
    const normalized = query.trim().toLocaleLowerCase();
    const out: SessionMatch[] = [];
    for (const repo of repos) {
      const repoHit = normalized
        ? repo.label.toLocaleLowerCase().includes(normalized)
        : false;
      for (const thread of repo.threads) {
        if (!thread.id) continue;
        if (
          normalized &&
          !repoHit &&
          !thread.label.toLocaleLowerCase().includes(normalized)
        ) {
          continue;
        }
        out.push({
          id: thread.id,
          label: thread.label,
          engine: thread.engine,
          time: thread.time,
          workspace: placeLabel(repo.label, thread.folder),
        });
        if (out.length >= MAX_RESULTS) return out;
      }
    }
    return out;
  }, [repos, query]);
  // The chips only exist once the content lane can be live (≥2 chars); under
  // that the stored filter is not applied, so a hidden chip can never blank
  // the list out from under the user.
  const filtersLive = trimmedQuery.length >= MESSAGE_SEARCH_MIN_CHARS;
  const showTitleRows = !filtersLive || showTitle;
  const titleRows = showTitleRows ? titleMatches : EMPTY_MATCHES;

  // A session matching by title is not repeated as a content hit — but only
  // while the title rows are actually on screen.
  const content = useMemo(() => {
    if (!showContent) return EMPTY_HITS;
    if (contentHits.length === 0) return contentHits;
    if (!showTitleRows) return contentHits;
    const titled = new Set(titleRows.map((m) => m.id));
    return contentHits.filter((h) => !titled.has(`${h.engine}/${h.sessionId}`));
  }, [showContent, showTitleRows, titleRows, contentHits]);
  const rowCount = titleRows.length + content.length;

  // Inclusive filter toggles: un-pressing the last pressed chip flips both
  // back on (an all-off filter could only ever show an empty palette).
  const toggleLane = (lane: "title" | "content") => {
    const nextTitle = lane === "title" ? !showTitle : showTitle;
    const nextContent = lane === "content" ? !showContent : showContent;
    if (!nextTitle && !nextContent) {
      setShowTitle(true);
      setShowContent(true);
    } else {
      setShowTitle(nextTitle);
      setShowContent(nextContent);
    }
    setActiveIndex(0);
  };

  // Fresh query + cursor every time the palette opens, adjusted during
  // render (the React-docs pattern) so the first open paint already shows
  // the cleared box — a reset effect would flash the previous query.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setQuery("");
      setActiveIndex(0);
      // A fresh search starts with both lanes on, like the query reset.
      setShowTitle(true);
      setShowContent(true);
    }
  }
  // Same rule as the sidebar (the nearest registered project), so a message
  // found in ~/repo/api says ~/repo. A hit whose exact folder is a project the
  // sidebar does not list (archived) keeps that project's name.
  const projects = useMemo(() => repos.flatMap((r) => [r, ...(r.worktrees ?? [])]), [repos]);
  const placeOf = (hit: MessageSearchHit) => {
    const owner = ownerOf(hit.workspacePath, projects);
    if (!owner || (owner.folder && hit.workspaceName)) return hit.workspaceName ?? hit.workspacePath;
    return placeLabel(owner.project.label, owner.folder);
  };
  const jump = (match: SessionMatch) => {
    onClose();
    onThreadSelect?.(match.id);
  };
  const jumpContent = (hit: MessageSearchHit) => {
    onClose();
    onThreadSelect?.(`${hit.engine}/${hit.sessionId}`);
  };

  const jumpRow = (index: number) => {
    if (index < titleRows.length) jump(titleRows[index]);
    else jumpContent(content[index - titleRows.length]);
  };

  // The filtered list can shrink under the cursor; clamp the active row.
  const active = Math.min(activeIndex, Math.max(0, rowCount - 1));

  return (
    <PaletteDialog
      open={open}
      label={t("chat.searchSessions")}
      onClose={onClose}
      count={rowCount}
      active={active}
      onActiveChange={setActiveIndex}
      onPick={jumpRow}
      listRef={listRef}
      className="w-[560px]"
    >
        <PaletteHeader
          query={query}
          onQueryChange={(value) => {
            setQuery(value);
            setActiveIndex(0);
          }}
          filtersLive={filtersLive}
          showTitle={showTitle}
          showContent={showContent}
          onToggleLane={toggleLane}
          contentLoading={contentLoading}
          contentFailed={contentFailed}
          contentStats={contentStats}
        />
        <PaletteResults
          listRef={listRef}
          placeOf={placeOf}
          matches={titleRows}
          content={content}
          contentPending={contentPending}
          queryLongEnough={trimmedQuery.length >= MESSAGE_SEARCH_MIN_CHARS}
          active={active}
          onHover={setActiveIndex}
          onJump={jump}
          onJumpContent={jumpContent}
        />
    </PaletteDialog>
  );
}

/** Results listbox: title matches first, then the debounced FTS content
 *  lane, then the indexing notice. Rows are buttons with option roles so
 *  window-level arrow navigation can address them uniformly. */
function PaletteResults({
  placeOf,
  listRef,
  matches,
  content,
  contentPending,
  queryLongEnough,
  active,
  onHover,
  onJump,
  onJumpContent,
}: {
  placeOf: (hit: MessageSearchHit) => string;
  listRef: RefObject<HTMLDivElement>;
  matches: SessionMatch[];
  content: MessageSearchHit[];
  contentPending: number;
  /** Query meets MESSAGE_SEARCH_MIN_CHARS: the content lane is live. */
  queryLongEnough: boolean;
  active: number;
  onHover: (index: number) => void;
  onJump: (match: SessionMatch) => void;
  onJumpContent: (hit: MessageSearchHit) => void;
}) {
  const { t } = useTranslation();
  return (
    <div ref={listRef} role="listbox" className="max-h-[320px] overflow-y-auto p-2">
      {matches.length === 0 && content.length === 0 ? (
        <div className="px-2 py-6 text-center text-body-medium text-text-secondary">
          {t("chat.noSessions")}
        </div>
      ) : (
        matches.map((match, index) => (
          <PlainButton
            key={match.id}
            role="option"
            aria-selected={index === active}
            onMouseEnter={() => onHover(index)}
            onClick={() => onJump(match)}
            className={cx(
              "flex w-full cursor-pointer items-center gap-2 rounded-2lg px-2 py-1.5 text-left outline-none transition-colors",
              index === active && "bg-dropdown-item-hover-background",
            )}
          >
            {match.engine && (
              <EngineIcon
                engine={match.engine}
                size={12}
                className="size-3 shrink-0 text-foreground-icon-secondary"
              />
            )}
            <span className="min-w-0 flex-1 truncate text-body-medium text-text-primary">
              {match.label}
            </span>
            {match.time && (
              <span className="shrink-0 text-caption-1-medium text-text-tertiary">
                {match.time}
              </span>
            )}
            <span className="shrink-0 text-caption-1-medium text-text-tertiary">
              {match.workspace}
            </span>
          </PlainButton>
        ))
      )}
      {content.length > 0 && (
        <div
          aria-hidden
          className="px-2 pt-2 pb-1 text-caption-1-medium text-text-tertiary"
        >
          {t("chat.searchMessageMatches")}
        </div>
      )}
      {content.map((hit, i) => {
        const index = matches.length + i;
        return (
          <PlainButton
            key={`${hit.engine}/${hit.sessionId}`}
            role="option"
            aria-selected={index === active}
            onMouseEnter={() => onHover(index)}
            onClick={() => onJumpContent(hit)}
            className={cx(
              "flex w-full cursor-pointer flex-col gap-0.5 rounded-2lg px-2 py-1.5 text-left outline-none transition-colors",
              index === active && "bg-dropdown-item-hover-background",
            )}
          >
            <span className="flex w-full items-center gap-2">
              <EngineIcon
                engine={hit.engine}
                size={12}
                className="size-3 shrink-0 text-foreground-icon-secondary"
              />
              <span className="min-w-0 flex-1 truncate text-body-medium text-text-primary">
                {sessionTitle(hit, t("chat.untitledSession"))}
              </span>
              {hit.updatedAt ? (
                <span className="shrink-0 text-caption-1-medium text-text-tertiary">
                  {relativeTime(hit.updatedAt)}
                </span>
              ) : null}
              <span className="shrink-0 text-caption-1-medium text-text-tertiary">
                {placeOf(hit)}
              </span>
            </span>
            <span className="w-full truncate pl-5 text-caption-1-medium text-text-secondary">
              {hit.snippet.map((part, j) =>
                part.marked ? (
                  <mark
                    key={j}
                    className="rounded-xs bg-background-tertiary-warning px-0.5 text-text-warning-primary"
                  >
                    {part.text}
                  </mark>
                ) : (
                  <span key={j}>{part.text}</span>
                ),
              )}
            </span>
          </PlainButton>
        );
      })}
      {contentPending > 0 && queryLongEnough && (
        <div aria-live="polite" className="px-2 pt-1 pb-1 text-caption-1-medium text-text-tertiary">
          {t("chat.searchIndexing", { count: contentPending })}
        </div>
      )}
    </div>
  );
}
