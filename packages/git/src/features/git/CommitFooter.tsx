import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import CloudUpload from "lucide-react/dist/esm/icons/cloud-upload";
import { Button } from "@thock/ui/kit/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@thock/ui/shadcn/dropdown-menu";

interface CommitFooterProps {
  /** Without changes there is nothing to write. */
  hasChanges: boolean;
  /** Files the commit takes. */
  selectedCount: number;
  onCommit: () => void;
  onCommitAndPush: () => void;
  /** A commit is already in flight. */
  busy: boolean;
  commitMsg: string;
  onCommitMsgChange: (msg: string) => void;
}

/** The message box grows with its text from two lines up to this many. */
const MAX_LINES = 6;
/** text-ui line height and the box's vertical padding + border, in px. */
const LINE_HEIGHT = 20;
const BOX_CHROME = 14;

const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
const COMMIT_SHORTCUT = isMac ? "⌘ Enter" : "Ctrl Enter";

/** Where the commit is written, shaped like the conversation's composer: the
 *  message, then the button. The branch it goes to is named in the git bar. */
export function CommitFooter({
  hasChanges,
  selectedCount,
  onCommit,
  onCommitAndPush,
  busy,
  commitMsg,
  onCommitMsgChange,
}: CommitFooterProps) {
  const { t } = useTranslation();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Grow from 1 to MAX_LINES lines, then scroll inside the box.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const max = MAX_LINES * LINE_HEIGHT + BOX_CHROME;
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 2 * LINE_HEIGHT + BOX_CHROME), max)}px`;
  }, [commitMsg, hasChanges]);

  // A message already written is never hidden.
  if (!hasChanges && commitMsg.trim().length === 0) return null;
  const disabled = selectedCount === 0 || commitMsg.trim().length === 0 || busy;
  const commit = () => {
    if (!disabled) onCommit();
  };

  return (
    <div className="shrink-0 p-2">
      <div className="rounded-xl border border-line bg-control transition-colors duration-(--k-dur-instant) focus-within:border-line-strong">
        <textarea
          ref={textareaRef}
          value={commitMsg}
          onChange={(e) => onCommitMsgChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              commit();
            }
          }}
          placeholder={t("git.commitMessage")}
          aria-label={t("git.commitMessage")}
          rows={2}
          className="block w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-ui text-fg-1 outline-none placeholder:text-fg-3"
        />
        <div className="flex items-center justify-end p-1.5">
          <Button
            variant="primary"
            size="md"
            className="shrink-0 rounded-r-none"
            disabled={disabled}
            title={selectedCount === 0 ? t("git.pickFiles") : COMMIT_SHORTCUT}
            aria-keyshortcuts="Control+Enter Meta+Enter"
            onClick={commit}
          >
            {selectedCount > 0 ? t("git.commitFiles", { count: selectedCount }) : t("git.commit")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="primary"
                size="md"
                className="ml-px shrink-0 rounded-l-none px-1.5"
                disabled={disabled}
                aria-label={t("git.commitOptions")}
              >
                <ChevronDown aria-hidden className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top">
              <DropdownMenuItem onSelect={onCommitAndPush}>
                <CloudUpload aria-hidden />
                {t("git.commitAndPush")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </div>
  );
}
