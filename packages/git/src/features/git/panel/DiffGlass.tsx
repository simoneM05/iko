import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import X from "@thock/ui/icons/x";
import type { GitFileEntry } from "@thock/ipc";
import { joinPath } from "@thock/files/features/files/store";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { GlassPanel } from "@thock/ui/kit/glass-panel";
import { Button, kx } from "@thock/ui/kit/primitives";
import { SelectionBar, useDomSelection } from "@thock/workbench/components/application/selection-bar";
import { linesItem, type HandoffItem } from "@thock/workbench/handoff";
import type { DiffSource } from "../diff-source";
import { DiffLine } from "../DiffLine";
import { IMAGE_FILE_RE, ImageDiffBody } from "../DiffView";
import { HEIGHT, indexAt, LINE_HEIGHT, placeAt, rowsBetween, scrollFor, type Place } from "./diff-layout";
import { LARGE_LINES, linesOf, type DiffRow } from "./diff-rows";
import { Stats, StatusLetter } from "./Stats";
import { useDiffContents, type DiffContent } from "./use-diff-contents";

const WIDTH = 612;
const HEADER = 44;
/** Under each file; the bar of a file wider than the glass is there, never on a line. */
const FOOT = 12;
const IMAGE_BODY = 280;
const LARGE_BODY = 90;
const NOTE_BODY = 52;
/** Room taken at most by a file not read yet. */
const MAX_GUESS = 400;
/** Read and drawn this far past the edges of the screen. */
const AHEAD = 600;
const LINES_AHEAD = 300;
/** The file under this height, from the top, is the one being read. */
const READING_LINE = 60;

export interface DiffFile {
  entry: GitFileEntry;
  untracked?: boolean;
  source: DiffSource;
}

/** A file asked for in the list: `turn` tells two clicks on the same apart. */
export interface DiffFocus {
  path: string;
  turn: number;
}

const changedLines = (entry: GitFileEntry) => (entry.additions ?? 0) + (entry.deletions ?? 0);
const isImage = (entry: GitFileEntry) => IMAGE_FILE_RE.test(entry.path);

function bodyHeight(entry: GitFileEntry, content: DiffContent | undefined, held: boolean): number {
  if (held) return LARGE_BODY;
  if (isImage(entry) && content?.kind !== "error") return IMAGE_BODY;
  if (!content) return Math.min(MAX_GUESS, changedLines(entry) * LINE_HEIGHT + NOTE_BODY);
  if (content.kind === "lines" && content.rows.length > 0) return content.offsets[content.rows.length];
  return NOTE_BODY;
}

/**
 * The second glass: the diffs of every file of a group (the changes not
 * committed yet, or one commit), one after the other. Only the files near the
 * screen are read and only the lines on it are drawn.
 */
export function DiffGlass({ repoPath, files, epoch, focus, onReading, onClose }: {
  repoPath: string;
  files: DiffFile[];
  /** The state of the repository: when it changes the files are read again. */
  epoch: unknown;
  focus: DiffFocus;
  onReading: (path: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 0 });
  /** Huge files the user asked to see. */
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const isHeld = useCallback(
    (entry: GitFileEntry) => !isImage(entry) && changedLines(entry) > LARGE_LINES && !shown.has(entry.path),
    [shown],
  );

  // A file left out of the cache keeps the height it had.
  const heights = useRef(new Map<string, number>());
  const [wanted, setWanted] = useState<DiffSource[]>([]);
  const { contents, expand } = useDiffContents(wanted, epoch);
  const paths = useMemo(() => files.map((file) => file.entry.path), [files]);
  const tops = useMemo(() => {
    const out = [0];
    for (const { entry } of files) {
      const content = contents.get(entry.path)?.content;
      const known = heights.current.get(entry.path);
      const height = content || isHeld(entry) || known === undefined ? bodyHeight(entry, content, isHeld(entry)) : known;
      if (content) heights.current.set(entry.path, height);
      out.push(out[out.length - 1] + HEADER + height + FOOT);
    }
    return out;
  }, [files, contents, isHeld]);

  // The file asked for stays at the top until the user scrolls; after that,
  // the place being read stays still while files above it fill in.
  const [pinned, setPinned] = useState<string | null>(focus.path);
  const [seenFocus, setSeenFocus] = useState(focus);
  if (seenFocus !== focus) {
    setSeenFocus(focus);
    setPinned(focus.path);
  }
  const place = useRef<Place | null>(null);
  const expected = useRef(-1);
  const settle = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const target = pinned === null ? place.current : { path: pinned, into: 0 };
    const top = target && scrollFor(target, paths, tops);
    if (top != null && Math.abs(el.scrollTop - top) > 0.5) el.scrollTop = top;
    expected.current = el.scrollTop;
    place.current = placeAt(paths, tops, el.scrollTop);
    setView((old) => (old.top === el.scrollTop && old.height === el.clientHeight ? old : { top: el.scrollTop, height: el.clientHeight }));
  }, [paths, tops, pinned]);
  useLayoutEffect(settle, [settle, focus]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setView((old) => (old.height === el.clientHeight ? old : { ...old, height: el.clientHeight })));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    // Not where it was put: the user scrolled.
    if (Math.abs(el.scrollTop - expected.current) > 1) setPinned(null);
    place.current = placeAt(paths, tops, el.scrollTop);
    setView({ top: el.scrollTop, height: el.clientHeight });
  };

  // What is near the screen, and which file is being read.
  const last = files.length - 1;
  const near: [number, number] = [indexAt(tops, Math.max(0, view.top - AHEAD)), Math.min(last, indexAt(tops, view.top + view.height + AHEAD))];
  useEffect(() => {
    setWanted(files.slice(near[0], near[1] + 1).filter((file) => !isHeld(file.entry)).map((file) => file.source));
  }, [files, near[0], near[1], isHeld]);
  const atEnd = view.top > 0 && view.top + view.height >= tops[files.length] - 1;
  const readingPath = pinned !== null && paths.includes(pinned)
    ? pinned
    : paths[atEnd ? last : Math.max(0, Math.min(last, indexAt(tops, view.top + READING_LINE)))];
  useEffect(() => {
    if (readingPath !== undefined) onReading(readingPath);
  }, [readingPath, onReading]);

  const { selected, clear } = useDomSelection(scroller);
  const dropSelection = useCallback(() => {
    window.getSelection()?.removeAllRanges();
    clear();
  }, [clear]);
  const hasSelection = selected !== null;
  // Before the panel's own Esc (on the window): the selection goes first, then
  // this glass, then the panel.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const focused = document.activeElement;
      if (focused && focused !== document.body && !focused.closest("[data-panel-glass],[data-pane-switch]")) return;
      event.preventDefault();
      if (hasSelection) dropSelection();
      else onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [hasSelection, dropSelection, onClose]);

  /** The lines under the selection, whole, with the file each comes from. */
  const selectedItem = (): HandoffItem | null => {
    if (!selected || !scroller.current) return null;
    const rows = new Map<string, DiffRow[]>();
    for (const el of scroller.current.querySelectorAll<HTMLElement>("[data-diff-row]")) {
      if (!selected.range.intersectsNode(el)) continue;
      const path = el.dataset.diffFile!;
      const content = contents.get(path)?.content;
      const row = content?.kind === "lines" ? content.rows[Number(el.dataset.diffRow)] : undefined;
      if (row) rows.set(path, [...(rows.get(path) ?? []), row]);
    }
    const items = [...rows].flatMap(([path, list]): Extract<HandoffItem, { kind: "text" }>[] => {
      const lines = linesOf(list);
      const item = lines && linesItem(joinPath(repoPath, path), lines.from, lines.to, lines.text);
      return item?.kind === "text" ? [item] : [];
    });
    if (items.length < 2) return items[0] ?? null;
    return { kind: "text", name: `${items[0].name} +${items.length - 1}`, text: items.map((item) => item.text).join("\n\n") };
  };

  return (
    <GlassPanel width={WIDTH} aria-label={t("gitPanel.diff")} className="relative shrink">
      <div ref={scroller} onScroll={onScroll} style={{ overflowAnchor: "none" }} className="k-thin-scroll min-h-0 flex-auto overflow-y-auto overscroll-contain select-text">
        <div className="relative" style={{ height: tops[files.length] }}>
          {files.slice(near[0], near[1] + 1).map((file, i) => {
            const index = near[0] + i;
            const top = tops[index];
            return (
              <FileBlock
                key={file.entry.path}
                file={file}
                top={top}
                height={tops[index + 1] - top}
                content={contents.get(file.entry.path)?.content}
                held={isHeld(file.entry)}
                // In steps, so a small scroll draws nothing again.
                from={Math.floor((view.top - top - HEADER - LINES_AHEAD) / LINES_AHEAD) * LINES_AHEAD}
                to={Math.ceil((view.top + view.height - top - HEADER + LINES_AHEAD) / LINES_AHEAD) * LINES_AHEAD}
                onShow={setShown}
                onExpand={expand}
              />
            );
          })}
        </div>
      </div>
      <ToolButton aria-label={t("gitPanel.closeDiff")} title={t("gitPanel.closeDiff")} onClick={onClose} className="absolute top-2 right-2 z-20">
        <X aria-hidden className="size-4" />
      </ToolButton>
      <SelectionBar at={selected?.box ?? null} item={selectedItem} text={() => selected?.text ?? ""} onDone={dropSelection} />
    </GlassPanel>
  );
}

const FileBlock = memo(function FileBlock({ file, top, height, content, held, from, to, onShow, onExpand }: {
  file: DiffFile;
  top: number;
  height: number;
  content: DiffContent | undefined;
  held: boolean;
  /** Part of the body on the screen, in pixels from its start. */
  from: number;
  to: number;
  onShow: (add: (old: ReadonlySet<string>) => ReadonlySet<string>) => void;
  onExpand: (source: DiffSource, gap: DiffRow) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const { entry, source } = file;
  const cut = entry.path.lastIndexOf("/");
  const lines = changedLines(entry);
  return (
    <section aria-label={entry.path} className="absolute inset-x-0" style={{ top, height }}>
      <header className="sticky top-0 z-10 flex items-center gap-2 bg-(--k-glass-solid) pr-12 pl-3" style={{ height: HEADER }}>
        <StatusLetter status={entry.status} untracked={file.untracked} />
        <span title={entry.path} className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="truncate font-medium">{entry.path.slice(cut + 1)}</span>
          {cut > 0 && <span className="min-w-0 shrink-[3] truncate text-[12.5px] text-muted-foreground">{entry.path.slice(0, cut)}</span>}
        </span>
        <Stats additions={entry.additions} deletions={entry.deletions} />
      </header>
      {held ? (
        <div className="flex items-center justify-center gap-3 text-muted-foreground" style={{ height: LARGE_BODY }}>
          <span className="k-tnum">{t("gitPanel.lines", { count: lines, shown: lines.toLocaleString(i18n.language) })}</span>
          <Button onClick={() => onShow((old) => new Set(old).add(entry.path))}>{t("gitPanel.showDiff")}</Button>
        </div>
      ) : isImage(entry) && content?.kind !== "error" ? (
        <div className="flex flex-col" style={{ height: IMAGE_BODY }}>
          <ImageDiffBody file={entry.path} sides={content?.kind === "images" ? content.sides : null} error={null} />
        </div>
      ) : content?.kind === "lines" && content.rows.length > 0 ? (
        <Lines path={entry.path} content={content} from={from} to={to} onExpand={(gap) => onExpand(source, gap)} />
      ) : (
        <p role={content?.kind === "error" ? "alert" : undefined} className={kx("px-4 py-3", content?.kind === "error" ? "truncate text-error" : "text-muted-foreground")} title={content?.kind === "error" ? content.message : undefined}>
          {content?.kind === "error" ? content.message : t(content ? "git.noPreview" : "common.loading")}
        </p>
      )}
    </section>
  );
});

function Lines({ path, content, from, to, onExpand }: {
  path: string;
  content: Extract<DiffContent, { kind: "lines" }>;
  from: number;
  to: number;
  onExpand: (gap: DiffRow) => Promise<void>;
}) {
  const { rows, offsets, width } = content;
  const [first, end] = to <= 0 ? [0, 0] : rowsBetween(offsets, from, to);
  return (
    <div className="overflow-x-auto overflow-y-hidden overscroll-x-contain" style={{ height: offsets[rows.length] + FOOT }}>
      {/* As wide as its longest line, drawn or not. */}
      <div className="min-w-full font-code text-code" style={{ width: `calc(${width}ch + 64px)`, tabSize: 8, paddingTop: offsets[first] }}>
        {rows.slice(first, end).map((row, i) => (
          <div key={first + i} data-diff-row={first + i} data-diff-file={path} style={{ height: HEIGHT[row.kind] }}>
            {row.kind === "line" ? <DiffLine line={row.line} compact /> : <Between row={row} onExpand={onExpand} />}
          </div>
        ))}
      </div>
    </div>
  );
}

/** What stands between two pieces of a file. */
function Between({ row, onExpand }: { row: Exclude<DiffRow, { kind: "line" }>; onExpand: (gap: DiffRow) => Promise<void> }) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const look = "sticky left-0 flex w-max items-center pl-12 font-sans text-[12.5px] text-muted-foreground select-none";
  if (row.kind === "label") return <p className={look} style={{ height: HEIGHT.label }}>{t(row.label === "staged" ? "git.staged" : "git.unstaged")}</p>;
  if (row.kind === "cut") return <p className={look} style={{ height: HEIGHT.cut }}>{t("git.diffTooLarge")}</p>;
  const text = t("gitPanel.unchanged", { count: row.count, shown: row.count.toLocaleString(i18n.language) });
  if (row.stuck) return <p className={look} style={{ height: HEIGHT.gap }}>{text}</p>;
  return (
    <PlainButton
      disabled={busy}
      title={t("gitPanel.openLines")}
      onClick={() => {
        setBusy(true);
        void onExpand(row).finally(() => setBusy(false));
      }}
      className={kx(look, "rounded-md pr-3 hover:text-foreground disabled:opacity-60")}
      style={{ height: HEIGHT.gap }}
    >
      {text}
    </PlainButton>
  );
}
