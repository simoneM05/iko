import { Fragment, useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { NameHit, SearchHit } from "@thock/ipc";
import { kx } from "@thock/ui/kit/primitives";
import { getFileTreeIconSvg } from "../fileIcons";
import { fileName, joinPath } from "../store";
import type { FileLineRange } from "../text-reference";
import { GitLetterMark } from "./GitLetterMark";
import type { GitMarks } from "./git-marks";
import type { FileSearch } from "./use-file-search";

/** One result to open: a file, or a line of it. */
export interface Choice {
  rel: string;
  range?: FileLineRange;
}

/** The results in the order of the arrow keys: files, then lines. */
export function choicesOf(search: FileSearch | null): Choice[] {
  if (!search) return [];
  return [
    ...search.names.map(({ rel }) => ({ rel })),
    ...search.lines.map(({ rel, line }) => ({ rel, range: { from: line, to: line } })),
  ];
}

/** `text.slice(from, to)` with the parts inside `matches` standing out. */
function Marked({ text, matches, from = 0, to = text.length }: {
  text: string;
  matches: [number, number][];
  from?: number;
  to?: number;
}) {
  const parts: ReactNode[] = [];
  let at = from;
  for (const [start, end] of matches) {
    const a = Math.max(start, at);
    const b = Math.min(end, to);
    if (a >= b) continue;
    parts.push(text.slice(at, a), <mark key={a} className="bg-transparent font-semibold text-warning">{text.slice(a, b)}</mark>);
    at = b;
  }
  return <>{parts}{text.slice(at, to)}</>;
}

function FileLabel({ rel, matches, letter }: { rel: string; matches: NameHit["matches"]; letter: ReactNode }) {
  const name = fileName(rel);
  const start = rel.length - name.length;
  return (
    <>
      <span
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground [&>svg]:size-4"
        dangerouslySetInnerHTML={{ __html: getFileTreeIconSvg(name, false) }}
      />
      <span className="max-w-[70%] shrink-0 truncate"><Marked text={rel} matches={matches} from={start} /></span>
      <span className="min-w-0 flex-1 truncate text-right text-[12.5px] text-muted-foreground">
        <Marked text={rel} matches={matches} to={Math.max(0, start - 1)} />
      </span>
      {letter}
    </>
  );
}

export function SearchResults({ id, search, active, root, marks, onPoint, onOpen }: {
  id: string;
  search: FileSearch;
  active: number;
  root: string;
  marks: GitMarks;
  onPoint: (index: number) => void;
  onOpen: (choice: Choice) => void;
}) {
  const { t } = useTranslation();
  const list = useRef<HTMLDivElement>(null);
  const { names, lines, searching, error } = search;
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, names, lines]);

  const letterOf = (rel: string) => {
    const letter = marks.letters[joinPath(root, rel)];
    return letter && <GitLetterMark letter={letter} />;
  };
  const option = (index: number, choice: Choice, className: string, children: ReactNode) => (
    <div
      id={`${id}-${index}`}
      role="option"
      aria-selected={index === active}
      title={choice.rel}
      className={kx(
        "flex h-8 cursor-pointer items-center gap-2.5 rounded-[11px] px-2.5",
        index === active && "bg-(--k-glass-selected)",
        className,
      )}
      // The search keeps the focus: typing and the arrows go on.
      onMouseDown={(event) => event.preventDefault()}
      onMouseMove={() => index !== active && onPoint(index)}
      onClick={() => onOpen(choice)}
    >
      {children}
    </div>
  );
  const line = (hit: SearchHit, i: number) => (
    <Fragment key={`${hit.rel}:${hit.line}`}>
      {lines[i - 1]?.rel !== hit.rel && (
        <div role="presentation" className="flex h-8 items-center gap-2.5 px-2.5 text-muted-foreground">
          <FileLabel rel={hit.rel} matches={[]} letter={letterOf(hit.rel)} />
        </div>
      )}
      {option(
        names.length + i,
        { rel: hit.rel, range: { from: hit.line, to: hit.line } },
        "font-code text-[12.5px]",
        <>
          <span className="w-8 shrink-0 text-right text-muted-foreground">{hit.line}</span>
          <span className="overflow-hidden text-ellipsis whitespace-pre"><Marked text={hit.text} matches={hit.matches} /></span>
        </>,
      )}
    </Fragment>
  );

  const empty = names.length + lines.length === 0;
  return (
    <div className="k-thin-scroll min-h-0 flex-1 overflow-auto px-1 pb-1.5" aria-busy={searching}>
      <div ref={list} id={id} role="listbox" aria-label={t("filesPanel.results")}>
        {names.map((hit, i) => (
          <Fragment key={hit.rel}>
            {option(i, { rel: hit.rel }, "", <FileLabel rel={hit.rel} matches={hit.matches} letter={letterOf(hit.rel)} />)}
          </Fragment>
        ))}
        {names.length > 0 && lines.length > 0 && <div role="presentation" className="mx-2.5 my-1.5 h-px bg-(--k-glass-line)" />}
        {lines.map(line)}
      </div>
      {error && <p role="alert" className="px-2.5 py-2 text-[12.5px] break-words text-error">{error}</p>}
      {empty && !error && (
        <p role="status" className="px-2.5 py-2 text-muted-foreground">
          {t(searching ? "common.loading" : "filesPanel.noResults")}
        </p>
      )}
      {search.more && <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">{t("filesPanel.moreLines")}</p>}
    </div>
  );
}
