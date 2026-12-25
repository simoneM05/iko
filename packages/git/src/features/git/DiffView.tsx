import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { annotateDiff, markChangedWords, type AnnotatedLine } from "./diff-lines";
import { DiffLine } from "./DiffLine";
import type { DiffTarget } from "./store";

/* -------------------------------------------------------------------------- */

const DIFF_TRUNCATE_LINES = 2000;
const DIFF_VIRTUALIZE_LINES = 500;

/** Mirrors `files::is_image` in the backend, which also serves the bytes. */
export const IMAGE_FILE_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|ico)$/i;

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
      (target.commit
        ? ipc.gitCommitImages(workspacePath, target.commit, target.file)
        : ipc.gitDiffImages(workspacePath, target.file, target.staged))
        .then((sides) => {
          if (!cancelled) setImageDiff(sides);
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(errorText(err));
        });
    } else {
      (target.commit
        ? ipc.gitCommitDiff(workspacePath, target.commit, target.file)
        : ipc.gitDiff(workspacePath, target.file, target.staged))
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
  }, [workspacePath, target.file, target.staged, target.commit, entrySig, isImage]);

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
      <DiffViewHeader target={target} onBack={onBack} />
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
function DiffViewHeader({ target, onBack }: { target: DiffTarget; onBack: () => void }) {
  const { file, staged, commit } = target;
  const { t } = useTranslation();
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line-subtle px-2">
      <ToolButton
        aria-label={t("git.back")}
        title={t("git.back")}
        onClick={onBack}
      >
        <ArrowLeft aria-hidden className="size-4" strokeWidth={2} />
      </ToolButton>
      <span className="min-w-0 flex-1 truncate font-code text-small text-fg-1" title={file}>
        {file}
      </span>
      <span className="shrink-0 rounded-md bg-raised px-1.5 py-0.5 text-caption text-fg-3">
        {commit ? commit.slice(0, 7) : staged ? t("git.staged") : t("git.unstaged")}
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
export function ImageDiffBody({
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
              <PlainButton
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
              </PlainButton>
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
