import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { GitFileEntry } from "@thock/ipc";
import { joinPath } from "@thock/files/features/files/store";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { Button, Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { SelectionBar, useDomSelection } from "@thock/workbench/components/application/selection-bar";
import { linesItem, type HandoffItem } from "@thock/workbench/handoff";
import { slotOf, type DiffSource } from "../diff-source";
import { IMAGE_FILE_RE, ImageDiffBody } from "../DiffView";
import { CodeLine } from "./CodeLine";
import { HEIGHT, indexAt, LINE_HEIGHT, placeAt, rowsBetween, scrollFor, type Place } from "./diff-layout";
import { LARGE_LINES, linesOf, type DiffRow } from "./diff-rows";
import { isDeleted } from "../changed-files";
import { TreeChevron } from "@thock/ui/kit/tree";
import { IncludeBox } from "./IncludeBox";
import { FileIcon } from "./FileIcon";
import { LABEL, NAME } from "./page-rows";
import { Stats } from "./Stats";
import { useDiffContents, type DiffContent } from "./use-diff-contents";

const HEADER = 48;
/** What the first file of a group has over it. */
const TITLE = 40;
/** Under each file; the bar of a file wider than the glass is there, never on a line. */
const FOOT = 20;
/** Over the first line. */
const PAD = 8;
const IMAGE_BODY = 280;
const LARGE_BODY = 90;
const NOTE_BODY = 52;
/** Room taken at most by a file not read yet. */
const MAX_GUESS = 400;
/** Read and drawn this far past the edges of the screen. */
const AHEAD = 600;
const LINES_AHEAD = 300;

export interface DiffFile {
  entry: GitFileEntry;
  untracked?: boolean;
  /** Something of it is not staged, so it can be thrown away. */
  discardable?: boolean;
  /** In a commit already: there is nothing to choose. */
  made?: boolean;
  /** The group that starts with it. */
  title?: string;
  source: DiffSource;
}

/** What the head of a file can ask for; one object that never changes. */
export interface FileActions {
  /** Here it is told by its slot, as in `folded`. */
  toggleFold: (slot: string) => void;
  pass: (path: string, from: Element) => void;
  include: (path: string) => void;
  discard: (path: string) => void;
  menu: (event: MouseEvent<HTMLElement>, entry: GitFileEntry) => void;
}

/** The same object forever, whose functions are always the latest ones. */
export function useFileActions(handlers: FileActions): FileActions {
  const latest = useRef(handlers);
  latest.current = handlers;
  return useMemo(() => ({
    toggleFold: (slot) => latest.current.toggleFold(slot),
    pass: (path, from) => latest.current.pass(path, from),
    include: (path) => latest.current.include(path),
    discard: (path) => latest.current.discard(path),
    menu: (event, entry) => latest.current.menu(event, entry),
  }), []);
}

type LinesContent = Extract<DiffContent, { kind: "lines" }>;

const changedLines = (entry: GitFileEntry) => (entry.additions ?? 0) + (entry.deletions ?? 0);
const isImage = (entry: GitFileEntry) => IMAGE_FILE_RE.test(entry.path);

function bodyHeight(entry: GitFileEntry, content: DiffContent | undefined, held: boolean): number {
  if (held) return LARGE_BODY;
  if (isImage(entry) && content?.kind !== "error") return IMAGE_BODY;
  if (!content) return Math.min(MAX_GUESS, changedLines(entry) * LINE_HEIGHT + NOTE_BODY);
  if (content.kind === "lines" && content.rows.length > 0) {
    return content.offsets[content.offsets.length - 1] + PAD;
  }
  return NOTE_BODY;
}

/**
 * The files of a group (the changes not committed yet, or one commit), each
 * with its diff under its name; a click on the name folds it. `head` scrolls
 * with them. Only the files near the screen are read and only the lines on it
 * are drawn.
 */
export function DiffColumn({ repoPath, head, files, epoch, folded, included, busy, actions, bare = false, target }: {
  /** No name over the files: who shows them says which they are. */
  bare?: boolean;
  /** The file to bring to the top, by its slot; a new object asks again. */
  target?: { path: string } | null;
  repoPath: string;
  head: ReactNode;
  files: DiffFile[];
  /** The state of the repository: when it changes the files are read again. */
  epoch: unknown;
  /** Slots of the files shown by their name alone. */
  folded: ReadonlySet<string>;
  /** What the next commit takes; null for the files of a commit already made. */
  included: ReadonlySet<string> | null;
  /** A discard or a commit is running. */
  busy: boolean;
  actions: FileActions;
}) {
  const HEAD = bare ? 0 : HEADER;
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
  const paths = useMemo(() => files.map((file) => slotOf(file.source)), [files]);
  const tops = useMemo(() => {
    const out = [0];
    for (const { entry, source, title } of files) {
      const slot = slotOf(source);
      const head = HEAD + (title ? TITLE : 0);
      if (folded.has(slot)) {
        out.push(out[out.length - 1] + head);
        continue;
      }
      const content = contents.get(slot)?.content;
      const known = heights.current.get(slot);
      const height = content || isHeld(entry) || known === undefined ? bodyHeight(entry, content, isHeld(entry)) : known;
      if (content) heights.current.set(slot, height);
      out.push(out[out.length - 1] + head + height + FOOT);
    }
    return out;
  }, [files, contents, isHeld, folded, HEAD]);

  /** The files start under the head, which grows with what is written in it. */
  const top = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !top.current) return;
    const measure = () => {
      setMargin(top.current?.offsetHeight ?? 0);
      setView((old) => (old.height === el.clientHeight ? old : { ...old, height: el.clientHeight }));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    watch.observe(top.current);
    return () => watch.disconnect();
  }, []);

  // The place being read stays still while the files above it fill in.
  const place = useRef<Place | null>(null);
  const read = useCallback((el: HTMLElement) => {
    place.current = el.scrollTop > margin ? placeAt(paths, tops, el.scrollTop - margin) : null;
    setView((old) => (old.top === el.scrollTop && old.height === el.clientHeight ? old : { top: el.scrollTop, height: el.clientHeight }));
  }, [paths, tops, margin]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const target = place.current && scrollFor(place.current, paths, tops);
    if (target !== null && Math.abs(el.scrollTop - margin - target) > 0.5) el.scrollTop = target + margin;
    read(el);
  }, [read, paths, tops, margin]);

  useLayoutEffect(() => {
    const at = target ? paths.indexOf(target.path) : -1;
    if (at >= 0 && scroller.current) scroller.current.scrollTop = tops[at] + margin;
    // Only when asked: the files that fill in later do not move it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  // What is near the screen.
  const from = view.top - margin;
  const near: [number, number] = files.length === 0
    ? [0, -1]
    : [indexAt(tops, Math.max(0, from - AHEAD)), Math.min(files.length - 1, indexAt(tops, Math.max(0, from + view.height + AHEAD)))];
  useEffect(() => {
    setWanted(files.slice(near[0], near[1] + 1).filter(({ entry, source }) => !folded.has(slotOf(source)) && !isHeld(entry)).map((file) => file.source));
  }, [files, near[0], near[1], isHeld, folded]);

  const { selected, clear } = useDomSelection(scroller);
  const dropSelection = useCallback(() => {
    window.getSelection()?.removeAllRanges();
    clear();
  }, [clear]);
  const hasSelection = selected !== null;
  // Before the Esc of the page (on the window): the selection goes first.
  useEffect(() => {
    if (!hasSelection) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      dropSelection();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [hasSelection, dropSelection]);

  /** The lines under the selection, whole, with the file each comes from. */
  const selectedItem = (): HandoffItem | null => {
    if (!selected || !scroller.current) return null;
    const rows = new Map<string, DiffRow[]>();
    for (const el of scroller.current.querySelectorAll<HTMLElement>("[data-diff-row]")) {
      if (!selected.range.intersectsNode(el)) continue;
      const slot = el.dataset.diffFile!;
      const content = contents.get(slot)?.content;
      const row = content?.kind === "lines" ? content.rows[Number(el.dataset.diffRow)] : undefined;
      if (row) rows.set(slot, [...(rows.get(slot) ?? []), row]);
    }
    const items = [...rows].flatMap(([slot, list]): Extract<HandoffItem, { kind: "text" }>[] => {
      const lines = linesOf(list);
      const path = files[paths.indexOf(slot)]?.entry.path;
      const item = lines && path && linesItem(joinPath(repoPath, path), lines.from, lines.to, lines.text);
      return item && item.kind === "text" ? [item] : [];
    });
    if (items.length < 2) return items[0] ?? null;
    return { kind: "text", name: `${items[0].name} +${items.length - 1}`, text: items.map((item) => item.text).join("\n\n") };
  };

  return (
    <div ref={scroller} onScroll={(event) => read(event.currentTarget)} style={{ overflowAnchor: "none" }} className="k-thin-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div ref={top}>{head}</div>
      <div className="relative select-text" style={{ height: tops[files.length] }}>
        {files.slice(near[0], near[1] + 1).map((file, i) => {
          const start = tops[near[0] + i];
          const slot = slotOf(file.source);
          const head = HEAD + (file.title ? TITLE : 0);
          return (
            <FileBlock
              key={slot}
              file={file}
              bare={bare}
              top={start}
              height={tops[near[0] + i + 1] - start}
              folded={folded.has(slot)}
              included={file.made ? null : included && included.has(file.entry.path)}
              busy={busy}
              actions={actions}
              content={contents.get(slot)?.content}
              held={isHeld(file.entry)}
              // In steps, so a small scroll draws nothing again.
              from={Math.floor((from - start - head - LINES_AHEAD) / LINES_AHEAD) * LINES_AHEAD}
              to={Math.ceil((from + view.height - start - head + LINES_AHEAD) / LINES_AHEAD) * LINES_AHEAD}
              onShow={setShown}
              onExpand={expand}
            />
          );
        })}
      </div>
      <SelectionBar at={selected?.box ?? null} item={selectedItem} text={() => selected?.text ?? ""} onDone={dropSelection} />
    </div>
  );
}

const FileBlock = memo(function FileBlock({ file, bare, top, height, folded, included, busy, actions, content, held, from, to, onShow, onExpand }: {
  file: DiffFile;
  bare: boolean;
  top: number;
  height: number;
  folded: boolean;
  /** null: a commit already made has nothing to choose. */
  included: boolean | null;
  busy: boolean;
  actions: FileActions;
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
  const name = entry.path.slice(cut + 1);
  const lines = changedLines(entry);
  const gone = isDeleted(entry.status);
  return (
    <section aria-label={entry.path} className={kx("absolute inset-x-0", !bare && !folded && "border-b border-line-subtle")} style={{ top, height }}>
      {file.title && <h3 className={kx("flex items-center px-4 select-none", LABEL)} style={{ height: TITLE }}>{file.title}</h3>}
      {!bare && (
        // As over the file read by itself, closed by its name.
        <header className={kx("sticky top-0 z-10 flex items-center border-b border-line-subtle bg-panel select-none", included === null ? "pr-3" : "pr-1.5")} style={{ height: HEADER }} onContextMenu={(event) => actions.menu(event, entry)}>
          <PlainButton
            aria-expanded={!folded}
            title={entry.path}
            onClick={() => actions.toggleFold(slotOf(source))}
            className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 pl-3 text-left"
          >
            <TreeChevron open={!folded} />
            <FileIcon path={entry.path} />
            <span className={kx("max-w-[60%] shrink-0 truncate text-fg-1", NAME, gone && "line-through")}>{name}</span>
            {cut > 0 && <span className="min-w-0 truncate text-[12.5px] text-fg-3">{entry.path.slice(0, cut)}</span>}
            <Stats additions={entry.additions} deletions={entry.deletions} className="ml-auto pr-2 pl-2" />
          </PlainButton>
          {!gone && <IconButton icon="mention" size="sm" label={t("handoff.pass")} onClick={(event) => actions.pass(entry.path, event.currentTarget)} />}
          {file.discardable && <IconButton icon="discard" size="sm" label={t("git.discard")} disabled={busy} onClick={() => actions.discard(entry.path)} />}
          {included !== null && <IncludeBox state={included ? "all" : "none"} name={entry.path} onToggle={() => actions.include(entry.path)} />}
        </header>
      )}
      {folded ? null : held ? (
        <div className="flex items-center justify-center gap-3 text-muted-foreground" style={{ height: LARGE_BODY }}>
          <span className="k-tnum">{t("gitPanel.lines", { count: lines, shown: lines.toLocaleString(i18n.language) })}</span>
          <Button onClick={() => onShow((old) => new Set(old).add(entry.path))}>{t("gitPanel.showDiff")}</Button>
        </div>
      ) : isImage(entry) && content?.kind !== "error" ? (
        <div className="flex flex-col" style={{ height: IMAGE_BODY }}>
          <ImageDiffBody file={entry.path} sides={content?.kind === "images" ? content.sides : null} error={null} />
        </div>
      ) : content?.kind === "lines" && content.rows.length > 0 ? (
        <Lines slot={slotOf(source)} content={content} from={from} to={to} onExpand={(gap) => onExpand(source, gap)} />
      ) : (
        <p role={content?.kind === "error" ? "alert" : undefined} className={kx("px-4 py-3", content?.kind === "error" ? "truncate text-error" : "text-muted-foreground")} title={content?.kind === "error" ? content.message : undefined}>
          {content?.kind === "error" ? content.message : t(content ? "git.noPreview" : "common.loading")}
        </p>
      )}
    </section>
  );
});

const CODE = "font-code text-[calc(13px*var(--code-font-scale,1))] leading-[22px]";

function Lines({ slot, content, from, to, onExpand }: {
  slot: string;
  content: LinesContent;
  from: number;
  to: number;
  onExpand: (gap: DiffRow) => Promise<void>;
}) {
  const { rows, offsets, width } = content;
  const [first, end] = to <= 0 ? [0, 0] : rowsBetween(offsets, from, to);
  // As wide as its longest line, drawn or not.
  const wide = { width: `calc(${width}ch + 92px)`, tabSize: 8, paddingTop: offsets[first] + PAD };
  return (
    <div className="k-thin-scroll overflow-x-auto overflow-y-hidden overscroll-x-contain" style={{ height: offsets[rows.length] + PAD + FOOT }}>
      <div className={kx("min-w-full", CODE)} style={wide}>
        {rows.slice(first, end).map((row, i) => (
          <div key={first + i} data-diff-row={first + i} data-diff-file={slot} style={{ height: HEIGHT[row.kind] }}>
            {row.kind === "line" ? <CodeLine line={row.line} /> : <Between row={row} onExpand={onExpand} />}
          </div>
        ))}
      </div>
    </div>
  );
}

/** What stands between two pieces of a file, where its code starts. */
function Between({ row, onExpand }: { row: Exclude<DiffRow, { kind: "line" }>; onExpand: (gap: DiffRow) => Promise<void> }) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const look = "sticky left-0 flex h-full w-max items-center pl-[76px] font-sans text-[12.5px] text-fg-3 select-none";
  if (row.kind === "label") return <p className={look}>{t(row.label === "staged" ? "git.staged" : "git.unstaged")}</p>;
  if (row.kind === "cut") return <p className={look}>{t("git.diffTooLarge")}</p>;
  const text = t("gitPanel.unchanged", { count: row.count, shown: row.count.toLocaleString(i18n.language) });
  if (row.stuck) return <p className={look}>{text}</p>;
  return (
    <PlainButton
      disabled={busy}
      title={t("gitPanel.openLines")}
      onClick={() => {
        setBusy(true);
        void onExpand(row).finally(() => setBusy(false));
      }}
      className={kx(look, "relative cursor-pointer pr-3 hover:text-fg-1 disabled:opacity-60")}
    >
      <Icon name="unfoldAll" className="absolute left-[30px] size-[13px]" />
      {text}
    </PlainButton>
  );
}
