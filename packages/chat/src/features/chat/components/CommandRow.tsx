import { memo, useState } from "react";
import { useTranslation } from "react-i18next";
import Check from "@thock/ui/icons/check";
import Copy from "@thock/ui/icons/copy";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useCopied } from "@thock/ipc/hooks/use-copied";
import type { ChatFileOpener } from "../open-chat-file";
import type { EditLineStat } from "./edit-line-stats";
import type { ProcessItem } from "./timeline-rows";
import { toolCommand, toolLine } from "./tool-line";
import { ToolPayloadViewer } from "./ToolPayloadViewer";

/** Tools whose path argument always names a file, or always a folder. The
 * rest (grep's path can be either) fall back to the extension heuristic. */
const FILE_TARGET_TOOLS = new Set(["read", "write", "edit", "multiedit", "notebookedit", "read_file", "write_file", "edit_file"]);
const FOLDER_TARGET_TOOLS = new Set(["ls", "glob", "list_directory", "list_files"]);

function targetIsDir(tool: string, name: string): boolean {
  const key = tool.trim().toLowerCase();
  if (FILE_TARGET_TOOLS.has(key)) return false; // `Makefile`, `Dockerfile`
  if (FOLDER_TARGET_TOOLS.has(key)) return true; // `release/v1.2`
  // Same heuristic as the composer file tags: extension-less = folder.
  return !name.includes(".");
}

type FileTarget = { target: string; name: string; dir: string; open?: () => void };

/** The file a tool call names. Glob patterns, URLs, and path-less calls name
 * none — a pattern is not a file you can open, and a URL's last segment
 * (search targets like `artifact://0` → "0") would read as a folder. */
function fileTargetOf(
  path: string | null | undefined,
  tool: string,
  opener: ChatFileOpener | null | undefined,
  workspacePath: string,
): FileTarget | null {
  if (!path || /[*?{}[\]]/.test(path) || path.includes("://")) return null;
  // Read selectors (`file.ts:301-591:raw`, `img.svg:img`) are read modifiers,
  // not part of the file name — strip trailing `:` segments that are line
  // ranges or selector keywords. (Windows drive `C:` survives: its segment
  // starts with a backslash path, not a digit/keyword.)
  const segments = path.split(":");
  while (segments.length > 1) {
    const last = segments[segments.length - 1];
    if (/^\d/.test(last) || last === "raw" || last === "img" || last === "conflicts") {
      segments.pop();
    } else break;
  }
  const target = segments.join(":");
  const name = target.split(/[\\/]/).pop() ?? "";
  if (!name || name === "." || name === "..") return null;
  const root = workspacePath.replace(/[\\/]+$/, "");
  const inside = root && target.startsWith(root) && /[\\/]/.test(target[root.length] ?? "");
  const shown = inside ? target.slice(root.length + 1) : target;
  return {
    target,
    name,
    dir: shown.slice(0, shown.length - name.length),
    // Folders have no file to open, and `~/` / `../` targets never resolve;
    // every other target opens in the center editor, which is also where
    // image targets land (ImageFileView + lightbox).
    ...(opener && !targetIsDir(tool, name) && opener.canOpen(target)
      ? { open: () => opener.open(target) }
      : {}),
  };
}

const ADDED = "text-[var(--color-status-unseen)]";
const REMOVED = "text-text-error-primary";

export function EditStat({ stat }: { stat: EditLineStat }) {
  return (
    <span className="shrink-0 tabular-nums">
      {stat.additions > 0 && <span className={ADDED}>+{stat.additions}</span>}
      {stat.additions > 0 && stat.deletions > 0 && " "}
      {stat.deletions > 0 && <span className={REMOVED}>−{stat.deletions}</span>}
    </span>
  );
}

function CopyCommand({ item }: { item: ProcessItem }) {
  const { t } = useTranslation();
  const { copied, copy } = useCopied();
  const label = copied ? t("chat.copied") : t("chat.toolCopy");
  return (
    <PlainButton
      aria-label={label}
      title={label}
      onClick={() => copy(toolCommand(item))}
      className="relative z-1 flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-md opacity-0 outline-none group-hover/cmd:opacity-100 hover:bg-background-tertiary-hover focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-border-focus-ring"
    >
      {copied ? <Check aria-hidden className="size-3.5" /> : <Copy aria-hidden className="size-3.5" />}
    </PlainButton>
  );
}

/** One call as it was really made: the command, or the tool and its file. The
 *  whole line opens its output; the file name opens the file. */
function CommandLine({ item, open, onToggle, opener, workspacePath }: {
  item: ProcessItem;
  open: boolean;
  onToggle: () => void;
  opener?: ChatFileOpener | null;
  workspacePath: string;
}) {
  const { t } = useTranslation();
  const line = toolLine(item);
  const file = line.kind === "shell" ? null : fileTargetOf(item.path, item.text, opener, workspacePath);
  const hasPayload = item.args != null || item.result != null;
  const name = file && (
    <>
      <span className="truncate">{file.dir}</span>
      <span className="shrink-0">{file.name}</span>
    </>
  );
  return (
    <div className="group/cmd relative flex min-h-[26px] items-center gap-2.5 font-mono text-[13px] leading-5 text-text-tertiary">
      {hasPayload && (
        <PlainButton
          aria-expanded={open}
          aria-label={open ? t("chat.toolCallCollapse") : t("chat.toolCallExpand")}
          onClick={onToggle}
          className="absolute -inset-x-1.5 inset-y-0 cursor-pointer rounded-md outline-none hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        />
      )}
      <span className="pointer-events-none relative flex min-w-0 items-baseline gap-2.5">
        {line.verb && <span className="shrink-0">{line.verb}</span>}
        {line.kind === "shell" && !line.verb
          ? <span className="truncate" title={line.note}>{`$ ${line.text}`}</span>
          : line.text && <span className="truncate">{line.text}</span>}
        {file ? (
          file.open ? (
            <PlainButton
              title={file.target}
              aria-label={t("chat.toolFileOpen", { name: file.name })}
              onClick={file.open}
              className="pointer-events-auto flex min-w-0 cursor-pointer rounded-sm outline-none hover:text-text-primary hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
            >
              {name}
            </PlainButton>
          ) : (
            <span className="flex min-w-0">{name}</span>
          )
        ) : (
          item.path && line.kind !== "shell" && item.path !== line.text && <span className="truncate">{item.path}</span>
        )}
      </span>
      <CopyCommand item={item} />
      <span className="pointer-events-none relative ml-auto shrink-0 font-sans">
        {line.failed ? <span className={REMOVED}>{t("chat.toolFailed")}</span> : line.stat && <EditStat stat={line.stat} />}
      </span>
    </div>
  );
}

/** The line and, once clicked, what came out of it. */
export const CommandRow = memo(function CommandRow({ item, opener, workspacePath }: {
  item: ProcessItem;
  opener?: ChatFileOpener | null;
  workspacePath: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <CommandLine
        item={item}
        open={open}
        onToggle={() => setOpen((value) => !value)}
        opener={opener}
        workspacePath={workspacePath}
      />
      {open && (
        <div className="mb-1.5">
          <ToolPayloadViewer toolName={item.text} path={item.path ?? null} args={item.args} result={item.result} />
        </div>
      )}
    </>
  );
});
