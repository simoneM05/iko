import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import { Button } from "@thock/ui/kit/primitives";
import { pickedState } from "../use-changes";
import { CommitRail, RailRest } from "./LineGraph";
import { ChangeRow, CommitFileRow, CommitRow, FolderRow, type RowActions } from "./PanelRows";
import { ROW_LEFT, type Rail } from "./rail";
import { ROW_HEIGHT, type PanelRow } from "./rows";

/** The file the diff is on, and the commit it belongs to (none: not
 *  committed yet). */
export interface Reading {
  commit: string | null;
  path: string;
}

interface PanelListProps {
  /** What stands above the rows and scrolls with them. */
  top: ReactNode;
  rows: PanelRow[];
  /** Absent in a search: its commits do not follow one another. */
  rail: Rail | null;
  included: ReadonlySet<string>;
  reading: Reading | null;
  actions: RowActions;
  /** A discard or a commit is running. */
  changing: boolean;
  /** A branch is being made. */
  branching: boolean;
  moreFailed: boolean;
  onMore: () => void;
  /** Where it was scrolled, kept while the panel is closed. */
  offset: MutableRefObject<number>;
}

const OVERSCAN = 6;

/** The one list of the panel: only the rows near the screen are drawn. */
export const PanelList = memo(function PanelList({ top, rows, rail, included, reading, actions, changing, branching, moreFailed, onMore, offset }: PanelListProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  // The message box grows with its text: the rows start under it.
  useLayoutEffect(() => {
    const box = head.current;
    if (!box) return;
    const read = () => setMargin(box.offsetHeight);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => ROW_HEIGHT[rows[index].kind],
    getItemKey: useCallback((index: number) => rows[index].key, [rows]),
    overscan: OVERSCAN,
    scrollMargin: margin,
    initialOffset: () => offset.current,
  });
  useLayoutEffect(() => {
    if (scroller.current && offset.current) scroller.current.scrollTop = offset.current;
  }, [offset]);

  // The file being read stays in sight.
  const readingKey = reading && (reading.commit === null ? `f:${reading.path}` : `${reading.commit}:${reading.path}`);
  const latest = useRef(rows);
  latest.current = rows;
  useEffect(() => {
    const index = readingKey === null ? -1 : latest.current.findIndex((row) => row.key === readingKey);
    if (index >= 0) virtualizer.scrollToIndex(index, { align: "auto" });
  }, [readingKey, virtualizer]);

  return (
    <div
      ref={scroller}
      onScroll={(event) => {
        offset.current = event.currentTarget.scrollTop;
      }}
      className="k-thin-scroll min-h-0 flex-auto overflow-y-auto overscroll-contain px-2 pb-2"
    >
      <div ref={head}>{top}</div>
      <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map(({ index, start, key }) => {
          const row = rows[index];
          if (!row) return null;
          return (
            <div
              key={key}
              data-index={index}
              // Only the text of a commit has a height of its own.
              ref={row.kind === "body" ? virtualizer.measureElement : undefined}
              className="absolute top-0 left-0 w-full"
              style={{ height: row.kind === "body" ? undefined : ROW_HEIGHT[row.kind], transform: `translateY(${start - margin}px)` }}
            >
              <RowLines row={row} rail={rail} />
              <RowContent row={row} included={included} reading={readingKey === row.key} actions={actions} changing={changing} branching={branching} moreFailed={moreFailed} onMore={onMore} />
            </div>
          );
        })}
      </div>
    </div>
  );
});

function RowLines({ row, rail }: { row: PanelRow; rail: Rail | null }) {
  if (!rail || row.kind === "more") return null;
  if (row.kind === "commit") return <CommitRail rail={rail} index={row.index} />;
  if (row.kind === "nothing") return null;
  if ("index" in row && row.index !== undefined) return <RailRest rail={rail} index={row.index} />;
  return rail.dirty ? <RailRest rail={rail} /> : null;
}

function RowContent({ row, included, reading, actions, changing, branching, moreFailed, onMore }: Pick<PanelListProps, "included" | "actions" | "changing" | "branching" | "moreFailed" | "onMore"> & { row: PanelRow; reading: boolean }) {
  const { t } = useTranslation();
  switch (row.kind) {
    case "folder":
      return <FolderRow row={row} state={pickedState(row.files.map((file) => file.path), included)} actions={actions} busy={changing} />;
    case "change":
      return <ChangeRow file={row.file} name={row.name} folder={row.folder} depth={row.depth} included={included.has(row.file.path)} reading={reading} actions={actions} busy={changing} />;
    case "commit":
      return <CommitRow commit={row.commit} open={row.open} actions={actions} busy={branching} />;
    case "commitFile":
      return <CommitFileRow commit={row.commit} file={row.file} name={row.name} folder={row.folder} reading={reading} actions={actions} />;
    case "body":
      return <p style={{ paddingLeft: ROW_LEFT + 10 }} className="pt-0.5 pr-2 pb-2 text-[12.5px] leading-[18px] break-words whitespace-pre-wrap text-muted-foreground select-text">{row.text}</p>;
    case "note":
      return (
        <p role={"error" in row.note ? "alert" : undefined} style={{ paddingLeft: ROW_LEFT + 10 }} className={"error" in row.note ? "truncate pr-2 leading-[30px] text-error" : "truncate pr-2 text-[12.5px] leading-[30px] text-muted-foreground"} title={"error" in row.note ? row.note.error : undefined}>
          {"error" in row.note ? row.note.error : "hidden" in row.note ? t("git.moreFiles", { count: row.note.hidden }) : t("common.loading")}
        </p>
      );
    case "nothing":
      return (
        <p style={{ paddingLeft: ROW_LEFT + 10 }} className="leading-[34px] text-muted-foreground">
          {t(row.why === "clean" ? "git.noChanges" : row.why === "noMatch" ? "gitPanel.noMatch" : "git.noCommits")}
        </p>
      );
    case "more":
      return <MoreRow failed={moreFailed} onMore={onMore} />;
    case "space":
      return null;
  }
}

/** The end of what was read: coming near it reads the next page. */
function MoreRow({ failed, onMore }: { failed: boolean; onMore: () => void }) {
  const { t } = useTranslation();
  useEffect(() => {
    if (!failed) onMore();
  });
  return (
    <div style={{ paddingLeft: ROW_LEFT + 10 }} className="flex h-full items-center text-[12.5px] text-muted-foreground">
      {failed ? <Button variant="ghost" size="sm" onClick={onMore}>{t("git.olderCommits")}</Button> : t("common.loading")}
    </div>
  );
}
