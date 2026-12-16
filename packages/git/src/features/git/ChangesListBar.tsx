import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@thock/ui/components/base/checkbox/checkbox";
import { IconButton } from "@thock/ui/kit/primitives";
import type { ChangedFile } from "./changed-files";
import { SearchField } from "./SearchField";

interface ChangesListBarProps {
  files: ChangedFile[];
  query: string;
  onQueryChange: (query: string) => void;
  /** Of the files the list shows. */
  picked: "all" | "some" | "none";
  onTogglePicked: () => void;
}

/** One quiet line above the list: pick all, how much changed, find a file. */
export function ChangesListBar({ files, query, onQueryChange, picked, onTogglePicked }: ChangesListBarProps) {
  const { t } = useTranslation();
  // Back from another tab, a filter still in use shows its field.
  const [searching, setSearching] = useState(query !== "");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (searching && query === "") field.current?.focus();
    // Only when it opens: typing must not take the focus back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching]);
  const close = () => {
    onQueryChange("");
    setSearching(false);
  };
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 pr-2 pl-4 text-small">
      <Checkbox
        size="sm"
        isSelected={picked === "all"}
        isIndeterminate={picked === "some"}
        onChange={onTogglePicked}
        aria-label={t("git.selectAll")}
      />
      {searching ? (
        <SearchField ref={field} value={query} onChange={onQueryChange} onClose={close} label={t("git.searchFiles")} />
      ) : (
        <>
          <span className="k-tnum min-w-0 flex-1 truncate text-fg-2">{t("git.fileCount", { count: files.length })}</span>
          <span className="k-tnum flex shrink-0 gap-1.5">
            <span className="text-diff-add-mark">+{files.reduce((n, f) => n + (f.additions ?? 0), 0)}</span>
            <span className="text-diff-del-mark">−{files.reduce((n, f) => n + (f.deletions ?? 0), 0)}</span>
          </span>
          <IconButton icon="search" size="sm" label={t("git.searchFiles")} onClick={() => setSearching(true)} />
        </>
      )}
    </div>
  );
}
