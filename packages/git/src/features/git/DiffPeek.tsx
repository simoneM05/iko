import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import FileText from "lucide-react/dist/esm/icons/file-text";
import Maximize2 from "lucide-react/dist/esm/icons/maximize-2";
import type { GitImageDiff } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { Button } from "@thock/ui/kit/primitives";
import { annotateDiff, markChangedWords, type AnnotatedLine } from "./diff-lines";
import { DiffLine } from "./DiffLine";
import { IMAGE_FILE_RE } from "./DiffView";

/** Where the changes of one file are read from. */
export interface DiffSource {
  path: string;
  /** Changes when the file does: they are read again only then. */
  key: string;
  /** One patch, or two for a file staged in part. */
  patches: () => Promise<string[]>;
  images: () => Promise<GitImageDiff>;
}

/** Lines drawn at most: past them the whole diff is one click away. */
const MAX_LINES = 300;
/** Lines on screen before the preview scrolls. */
const VISIBLE_LINES = 14;
const LINE_HEIGHT = 20;
const IMAGE_HEIGHT = 160;
const ACTIONS_HEIGHT = 32;
/** Above and below the preview. */
const MARGIN = 4;

type Content =
  | { kind: "lines"; lines: AnnotatedLine[]; cut: boolean }
  | { kind: "images"; sources: string[] }
  | { kind: "error"; message: string };

/** The hunks alone: the row already names the file. */
function hunksOf(diff: string): string[] {
  const lines = diff.replace(/\n$/, "").split("\n");
  const start = lines.findIndex((line) => line.startsWith("@@"));
  return start < 0 ? [] : lines.slice(start);
}

async function load(source: DiffSource): Promise<Content> {
  if (IMAGE_FILE_RE.test(source.path)) {
    const sides = await source.images();
    return { kind: "images", sources: [sides.old, sides.new].filter((src) => src !== null) };
  }
  const all = (await source.patches()).flatMap((diff) => annotateDiff(hunksOf(diff)));
  return { kind: "lines", lines: markChangedWords(all.slice(0, MAX_LINES)), cut: all.length > MAX_LINES };
}

function bodyHeight(content: Content | null): number {
  if (content?.kind === "images" && content.sources.length > 0) return IMAGE_HEIGHT;
  if (content?.kind === "lines") return Math.max(1, Math.min(VISIBLE_LINES, content.lines.length)) * LINE_HEIGHT;
  return 2 * LINE_HEIGHT;
}

/** Height of a preview still being read. */
export const PEEK_HEIGHT = 2 * LINE_HEIGHT + ACTIONS_HEIGHT + 2 * MARGIN;

interface DiffPeekProps {
  source: DiffSource;
  onOpenDiff: () => void;
  /** Absent for a file that is not on disk. */
  onOpenFile?: () => void;
  /** Its height, known from the number of lines: a long list places the rows
   *  after it without measuring. */
  onHeight?: (path: string, height: number) => void;
}

/** A file's changes under its row, to read them without leaving the list. */
export function DiffPeek({ source, onOpenDiff, onOpenFile, onHeight }: DiffPeekProps) {
  const { t } = useTranslation();
  const [content, setContent] = useState<Content | null>(null);
  const { path, key } = source;

  useEffect(() => {
    let stale = false;
    load(source).then(
      (next) => !stale && setContent(next),
      (err: unknown) => !stale && setContent({ kind: "error", message: errorText(err) }),
    );
    return () => {
      stale = true;
    };
    // `source` is a new object at every render; its key tells the file apart.
  }, [key]);

  const body = bodyHeight(content);
  useEffect(() => onHeight?.(path, body + ACTIONS_HEIGHT + 2 * MARGIN), [onHeight, path, body]);

  return (
    <div style={{ paddingBlock: MARGIN }}>
      <div className="overflow-hidden rounded-lg bg-raised">
        <div style={{ height: body }} className="overflow-auto overscroll-contain">
          {content === null ? (
            <p className="p-2.5 text-small text-fg-3">{t("common.loading")}</p>
          ) : content.kind === "error" ? (
            <p role="alert" className="p-2.5 text-small text-error">{content.message}</p>
          ) : content.kind === "images" && content.sources.length > 0 ? (
            <div className="flex h-full gap-2 p-2">
              {content.sources.map((src) => (
                <img key={src} src={src} alt="" className="min-w-0 flex-1 object-contain" />
              ))}
            </div>
          ) : content.kind === "lines" && content.lines.length > 0 ? (
            <div className="w-max min-w-full">
              {content.lines.map((line, index) => <DiffLine key={index} line={line} compact />)}
            </div>
          ) : (
            <p className="p-2.5 text-small text-fg-3">{t("git.noPreview")}</p>
          )}
        </div>
        <div style={{ height: ACTIONS_HEIGHT }} className="flex items-center gap-1 px-1">
          <Button variant="ghost" size="sm" onClick={onOpenDiff}>
            <Maximize2 aria-hidden className="size-3.5" />
            {t(content?.kind === "lines" && content.cut ? "git.openWholeDiff" : "git.openDiff")}
          </Button>
          {onOpenFile && (
            <Button variant="ghost" size="sm" onClick={onOpenFile}>
              <FileText aria-hidden className="size-3.5" />
              {t("files.openFile")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
