"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "@thock/ui/kit/primitives";
import GitBranch from "@thock/ui/icons/git-branch";
import Plus from "@thock/ui/icons/plus";
import Search from "@thock/ui/icons/search";
import { Dropdown, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import { GlassDivider, GlassPopover, GlassRow } from "@thock/ui/components/base/dropdown/glass-menu";
import { cx } from "@thock/ui/utils/cx";
import { TRAY_BUTTON } from "./tray-styles";

/**
 * The branch in the tray under the composer: switch to another one, or start a
 * new one from here. Contents are props-driven.
 */

export interface BranchMenuItem {
  name: string;
  /** Remote-tracking branch (`origin/x`); rendered with the remote badge. */
  isRemote?: boolean;
}

const FIELD =
  "min-w-0 flex-1 bg-transparent text-[13.5px] leading-5 text-foreground outline-none placeholder:text-muted-foreground";

/** Status-bar trigger + branch popover. `repoName` labels the repository the
 * branch belongs to when the followed repo is a nested one (file-tree
 * selection inside a subfolder repository), never the workspace default. */
export function BranchMenu({
  branches,
  currentName,
  repoName,
  onSelect,
  onCreate,
}: {
  /** Local and remote-tracking branches; empty until the first load. */
  branches: BranchMenuItem[];
  currentName?: string;
  /** Repository display name; renders as a prefix when set. */
  repoName?: string;
  onSelect?: (name: string) => void;
  /** Creates a branch from the current commit and switches to it; without it
   *  the row is not offered. */
  onCreate?: (name: string) => void;
}) {
  const { t } = useTranslation();
  const [isOpen, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  /** The name being typed for a new branch; null while not creating one. */
  const [draft, setDraft] = useState<string | null>(null);

  // Stale filter text must not survive into the next open: a branch list that
  // silently lost rows on reopen reads as data loss.
  useEffect(() => {
    if (isOpen) return;
    setQuery("");
    setDraft(null);
  }, [isOpen]);

  // An empty query returns the original array, so the unfiltered render path is
  // what it was before the filter existed.
  const filteredBranches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle.length === 0) return branches;
    return branches.filter((branch) => branch.name.toLowerCase().includes(needle));
  }, [branches, query]);

  const create = () => {
    // Git refuses spaces in a branch name; people type them.
    const name = (draft ?? "").trim().replace(/\s+/g, "-");
    if (!name) return;
    onCreate?.(name);
    setOpen(false);
  };
  const shown = currentName ?? "…";

  return (
    <Dropdown isOpen={isOpen} onOpenChange={setOpen}>
      <DropdownTrigger
        title={isOpen ? undefined : repoName ? `${repoName} · ${shown}` : currentName}
        className={cx(TRAY_BUTTON, "max-w-full overflow-hidden")}
      >
        <Icon name="branch" className="size-3.5 shrink-0" />
        {repoName && (
          <>
            <span className="min-w-0 truncate">{repoName}</span>
            <span aria-hidden className="shrink-0 opacity-60">·</span>
          </>
        )}
        <span className="min-w-0 truncate">{shown}</span>
      </DropdownTrigger>

      <GlassPopover aria-label={t("git.branch")} placement="top start" width={256}>
        {/* The filter stays out of the scroller, which would carry it away. */}
        <div className="flex h-[38px] w-full shrink-0 items-center gap-[11px] px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <input
            data-autofocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("git.searchBranches")}
            aria-label={t("git.searchBranches")}
            className={FIELD}
          />
        </div>
        <div className="flex max-h-64 w-full flex-col overflow-y-auto">
          {filteredBranches.map((branch) => (
            <GlassRow
              key={branch.name}
              // On the whole row, not just the clipped name: any part of it
              // must reveal the full branch name (NativeTitleTooltip).
              title={branch.name}
              checked={branch.name === currentName}
              aria-pressed={branch.name === currentName}
              onClick={() => {
                // Compare against the displayed current name, not a cached
                // isCurrent: the list snapshot lags behind external
                // checkouts and would no-op the click.
                if (branch.name !== currentName) onSelect?.(branch.name);
                setOpen(false);
              }}
            >
              <GitBranch className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 truncate">{branch.name}</span>
              {branch.isRemote && (
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{t("git.remoteBranch")}</span>
              )}
            </GlassRow>
          ))}
          {/* Only the filter can empty a populated list: a branch list that
              has not loaded yet shows no message. */}
          {query.trim().length > 0 && filteredBranches.length === 0 && (
            <span className="px-3 py-2 text-[13.5px] leading-5 text-muted-foreground">
              {t("git.noMatchingBranches")}
            </span>
          )}
        </div>
        {onCreate && (
          <>
            <GlassDivider />
            {draft === null ? (
              // What was searched and not found is the likely new name.
              <GlassRow onClick={() => setDraft(filteredBranches.length === 0 ? query : "")}>
                <Plus className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 truncate">{t("git.newBranch")}</span>
              </GlassRow>
            ) : (
              <div className="flex h-[38px] w-full shrink-0 items-center gap-[11px] rounded-xl bg-(--k-glass-selected) px-3">
                <Plus className="size-4 shrink-0" aria-hidden />
                <input
                  autoFocus
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) create();
                  }}
                  placeholder={t("git.branchNamePlaceholder")}
                  aria-label={t("git.branchNamePlaceholder")}
                  className={FIELD}
                />
                <kbd aria-hidden className="shrink-0 font-sans text-xs text-muted-foreground">↵</kbd>
              </div>
            )}
          </>
        )}
      </GlassPopover>
    </Dropdown>
  );
}
