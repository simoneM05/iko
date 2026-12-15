import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer, type ReactVirtualizer } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import ArrowLeft from "lucide-react/dist/esm/icons/arrow-left";
import { ImageLightbox } from "@thock/ui/components/base/image-lightbox";
import {
  ipc,
  type GitFileEntry,
  type GitImageDiff,
  type GitStatus,
} from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { kx } from "@thock/ui/kit/primitives";
import type { DiffTarget } from "./store";

/* -------------------------------------------------------------------------- */

const DIFF_TRUNCATE_LINES = 2000;
const DIFF_VIRTUALIZE_LINES = 500;

/** Mirrors `files::is_image` in the backend, which also serves the bytes. */
const IMAGE_FILE_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|ico)$/i;

export function DiffView({
  workspacePath,
  target,
  status,
  onBack,
}: {
  workspacePath: string;
  target: DiffTarget;
  status: GitStatus | undefined;
  onBack: () => void;
}) {
  const [diffText, setDiffText] = useState<string | null>(null);
  const [imageDiff, setImageDiff] = useState<GitImageDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const isImage = IMAGE_FILE_RE.test(target.file);

  // Reload when the target changes or when THIS file's status row changes
  // (stage/unstage flips its list membership, edits move add/del counts).
  // Depending on the whole `status` object reloaded the diff on every
  // background poll refresh — a new object each time — even when this file
  // was untouched.
  const entry = findStatusEntry(status, target);
  const entrySig = entrySignature(entry);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    // Binary images have no meaningful patch text — libgit2 only reports
    // "Binary files … differ" — so fetch both revisions as data URLs.
    if (isImage) {
      setImageDiff(null);
      ipc
        .gitDiffImages(workspacePath, target.file, target.staged)
        .then((sides) => {
          if (!cancelled) setImageDiff(sides);
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(errorText(err));
        });
    } else {
      ipc
        .gitDiff(workspacePath, target.file, target.staged)
        .then((text) => {
          if (!cancelled) setDiffText(text);
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(errorText(err));
        });
    }
    return () => {
      cancelled = true;
    };
  }, [workspacePath, target.file, target.staged, entrySig, isImage]);

  const { lines, truncated } = useMemo<{ lines: AnnotatedLine[] | null; truncated: boolean }>(() => {
    if (diffText === null) return { lines: null, truncated: false };
    const all = diffText.split("\n");
    const over = all.length > DIFF_TRUNCATE_LINES;
    return {
      lines: markChangedWords(annotateDiff(over ? all.slice(0, DIFF_TRUNCATE_LINES) : all)),
      truncated: over,
    };
  }, [diffText]);

  const virtualize = lines !== null && lines.length > DIFF_VIRTUALIZE_LINES;

  const rowVirtualizer = useVirtualizer({
    count: virtualize && lines ? lines.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 20,
    overscan: 30,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DiffViewHeader file={target.file} staged={target.staged} onBack={onBack} />
      {isImage ? (
        <ImageDiffBody file={target.file} sides={imageDiff} error={error} />
      ) : (
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
          <DiffContent
            error={error}
            lines={lines}
            truncated={truncated}
            virtualize={virtualize}
            rowVirtualizer={rowVirtualizer}
          />
        </div>
      )}
    </div>
  );
}

/** Back button + file path + staged/unstaged label above the diff. */
function DiffViewHeader({
  file,
  staged,
  onBack,
}: {
  file: string;
  staged: boolean;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line-subtle px-2">
      <button
        type="button"
        aria-label={t("git.back")}
        title={t("git.back")}
        onClick={onBack}
        className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-2 transition-colors duration-(--k-dur-instant) hover:bg-hover hover:text-fg-1"
      >
        <ArrowLeft aria-hidden className="size-4" strokeWidth={1.5} />
      </button>
      <span className="min-w-0 flex-1 truncate font-code text-small text-fg-1" title={file}>
        {file}
      </span>
      <span className="shrink-0 rounded-md bg-raised px-1.5 py-0.5 text-caption text-fg-3">
        {staged ? t("git.staged") : t("git.unstaged")}
      </span>
    </div>
  );
}

/** Error / loading / virtualized / plain render branches of the diff body. */
function DiffContent({
  error,
  lines,
  truncated,
  virtualize,
  rowVirtualizer,
}: {
  error: string | null;
  lines: AnnotatedLine[] | null;
  truncated: boolean;
  virtualize: boolean;
  rowVirtualizer: ReactVirtualizer<HTMLDivElement, Element>;
}) {
  const { t } = useTranslation();
  return (
    <>
      {error ? (
        <p className="p-3 text-small text-error">{error}</p>
      ) : lines === null ? (
        <p className="p-3 text-ui text-fg-3">{t("common.loading")}</p>
      ) : virtualize ? (
        <div style={{ height: rowVirtualizer.getTotalSize(), position: "relative" }}>
          {rowVirtualizer.getVirtualItems().map((row) => (
            <div
              key={row.key}
              data-index={row.index}
              ref={rowVirtualizer.measureElement}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                transform: `translateY(${row.start}px)`,
              }}
              className="w-full"
            >
              <DiffLine line={lines[row.index]} />
            </div>
          ))}
        </div>
      ) : (
        <div className="py-1">
          {lines.map((line) => (
            <DiffLine key={`${line.oldNo ?? ""}-${line.newNo ?? ""}-${line.text}`} line={line} />
          ))}
        </div>
      )}
      {truncated && lines !== null && (
        <p className="sticky bottom-0 border-t border-line-subtle bg-sheet px-3 py-1.5 text-small text-fg-3">
          {t("git.diffTooLarge")}
        </p>
      )}
    </>
  );
}

/** Before / after image preview. Sides that do not exist in a revision are
 *  dropped, so a newly added image shows one pane, not an empty compare. */
function ImageDiffBody({
  file,
  sides,
  error,
}: {
  file: string;
  sides: GitImageDiff | null;
  error: string | null;
}) {
  const { t } = useTranslation();
  const [zoom, setZoom] = useState<{ src: string; label: string } | null>(null);

  if (error) {
    return <p className="p-3 text-small text-error">{error}</p>;
  }
  if (sides === null) {
    return <p className="p-3 text-ui text-fg-3">{t("common.loading")}</p>;
  }
  const both = sides.old !== null && sides.new !== null;
  const panes: { key: string; label: string; src: string }[] = [];
  if (sides.old !== null) {
    panes.push({
      key: "old",
      label: both ? t("git.imageBefore") : t("git.deleted"),
      src: sides.old,
    });
  }
  if (sides.new !== null) {
    panes.push({
      key: "new",
      label: both ? t("git.imageAfter") : t("git.newFile"),
      src: sides.new,
    });
  }
  if (panes.length === 0) {
    return <p className="p-3 text-ui text-fg-3">{t("git.noChanges")}</p>;
  }

  return (
    <>
      <div className="flex min-h-0 flex-1 gap-2 p-2">
        {panes.map((pane) => (
          <div
            key={pane.key}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-line-subtle bg-raised"
          >
            <div className="shrink-0 border-b border-line-subtle px-2 py-1 text-caption text-fg-3">
              {pane.label}
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-2">
              <button
                type="button"
                onClick={() => setZoom({ src: pane.src, label: pane.label })}
                aria-label={`${pane.label}: ${file}`}
                title={t("chat.zoomIn")}
                className="flex h-full w-full cursor-zoom-in items-center justify-center"
              >
                <img
                  src={pane.src}
                  alt=""
                  className="max-h-full max-w-full object-contain"
                />
              </button>
            </div>
          </div>
        ))}
      </div>
      {zoom && (
        <ImageLightbox
          src={zoom.src}
          name={`${zoom.label} · ${file}`}
          onClose={() => setZoom(null)}
        />
      )}
    </>
  );
}

interface AnnotatedLine {
  text: string;
  oldNo: number | null;
  newNo: number | null;
  /** Changed span of a paired removed/added line, as [start, end) indices
   *  into `text`; drawn in the stronger word shade. */
  word?: [number, number];
}

/** The status row for the diff target: staged list, else unstaged/untracked. */
function findStatusEntry(
  status: GitStatus | undefined,
  target: DiffTarget,
): GitFileEntry | undefined {
  return target.staged
    ? status?.staged.find((e) => e.path === target.file)
    : (status?.unstaged.find((e) => e.path === target.file) ??
        status?.untracked.find((e) => e.path === target.file));
}

/** Changes when the file's status row does — used to retrigger the diff load. */
function entrySignature(entry: GitFileEntry | undefined): string {
  return entry
    ? `${entry.status}:${entry.additions ?? ""}:${entry.deletions ?? ""}`
    : "";
}

/** Assign old/new line numbers from @@ hunk headers (unified diff). */
function annotateDiff(lines: string[]): AnnotatedLine[] {
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  return lines.map((text) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      return { text, oldNo: null, newNo: null };
    }
    if (!inHunk) return { text, oldNo: null, newNo: null };
    if (text.startsWith("+")) return { text, oldNo: null, newNo: newLine++ };
    if (text.startsWith("-")) return { text, oldNo: oldLine++, newNo: null };
    return { text, oldNo: oldLine++, newNo: newLine++ };
  });
}

/**
 * Word-level emphasis for edited lines: a run of removed lines followed by a
 * run of added lines of the same length is read as line-for-line edits, and
 * each pair gets the part between their common prefix and suffix marked.
 * Lines with nothing in common keep the plain line shade only.
 */
function markChangedWords(lines: AnnotatedLine[]): AnnotatedLine[] {
  let i = 0;
  while (i < lines.length) {
    if (diffLineKind(lines[i].text) !== "del") {
      i++;
      continue;
    }
    let delEnd = i;
    while (delEnd < lines.length && diffLineKind(lines[delEnd].text) === "del") delEnd++;
    let addEnd = delEnd;
    while (addEnd < lines.length && diffLineKind(lines[addEnd].text) === "add") addEnd++;
    if (delEnd - i === addEnd - delEnd) {
      for (let k = 0; k < delEnd - i; k++) pairWords(lines[i + k], lines[delEnd + k]);
    }
    i = Math.max(addEnd, i + 1);
  }
  return lines;
}

function pairWords(removed: AnnotatedLine, added: AnnotatedLine) {
  // Index 0 is the +/- marker; compare the content after it.
  const a = removed.text;
  const b = added.text;
  const limit = Math.min(a.length, b.length) - 1;
  let prefix = 0;
  while (prefix < limit && a[1 + prefix] === b[1 + prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < limit - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }
  // Nothing shared: the whole line changed, the line shade says it already.
  if (prefix === 0 && suffix === 0) return;
  const removedSpan: [number, number] = [1 + prefix, a.length - suffix];
  const addedSpan: [number, number] = [1 + prefix, b.length - suffix];
  if (removedSpan[0] < removedSpan[1]) removed.word = removedSpan;
  if (addedSpan[0] < addedSpan[1]) added.word = addedSpan;
}

/** Classify a unified-diff line; `+++`/`---` file headers are not add/del. */
function diffLineKind(text: string): "add" | "del" | "hunk" | null {
  if (text.startsWith("+") && !text.startsWith("+++")) return "add";
  if (text.startsWith("-") && !text.startsWith("---")) return "del";
  if (text.startsWith("@@")) return "hunk";
  return null;
}

/** Code lines (added, removed, context) in fg-1; hunk headers fg-2; file
 *  headers (`diff --git`, `index`, `---`/`+++`) recede to fg-3. */
function diffTextColor(kind: ReturnType<typeof diffLineKind>, text: string): string {
  if (kind === "add" || kind === "del") return "text-fg-1";
  if (kind === "hunk") return "text-fg-2";
  return text.startsWith(" ") ? "text-fg-1" : "text-fg-3";
}

/**
 * One diff line. Colour sits only in the background (GitHub Primer's rule):
 * the text stays fg-1 so added and removed code reads like the rest; a 2px
 * mark next to the line numbers carries the side for a quick scan.
 */
const DiffLine = memo(function DiffLine({ line }: { line: AnnotatedLine }) {
  const text = line.text;
  const kind = diffLineKind(text);
  const word = line.word;
  return (
    <div
      data-diff-kind={kind ?? "context"}
      className={kx(
        "flex whitespace-pre-wrap break-all font-code text-code",
        kind === "add" && "bg-diff-add",
        kind === "del" && "bg-diff-del",
        kind === "hunk" && "bg-accent-soft",
      )}
    >
      <span className="k-tnum w-10 shrink-0 pr-2 text-right text-fg-3 select-none">
        {line.oldNo ?? ""}
      </span>
      <span className="k-tnum w-10 shrink-0 pr-2 text-right text-fg-3 select-none">
        {line.newNo ?? ""}
      </span>
      <span
        aria-hidden
        className={kx(
          "w-0.5 shrink-0 self-stretch",
          kind === "add" && "bg-diff-add-mark",
          kind === "del" && "bg-diff-del-mark",
        )}
      />
      <span
        className={kx(
          "min-w-0 flex-1 pr-3 pl-2",
          diffTextColor(kind, text),
        )}
      >
        {text.length === 0 ? (
          " "
        ) : word ? (
          <>
            {text.slice(0, word[0])}
            <span
              data-diff-word
              className={kx("rounded-[2px]", kind === "add" ? "bg-diff-add-word" : "bg-diff-del-word")}
            >
              {text.slice(word[0], word[1])}
            </span>
            {text.slice(word[1])}
          </>
        ) : (
          text
        )}
      </span>
    </div>
  );
});
