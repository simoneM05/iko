import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button, kx } from "@thock/ui/kit/primitives";
import { useGitStore } from "./store";

interface CommitFooterProps {
  workspacePath: string;
  /** Current branch, named in the button so a commit never lands on the
   *  wrong one unnoticed; undefined (loading, detached) falls back to
   *  the plain "Commit". */
  branch?: string;
  stagedCount: number;
  /** A commit is already in flight. */
  busy: boolean;
  commitMsg: string;
  onCommitMsgChange: (msg: string) => void;
  run: (key: string, action: () => Promise<unknown>) => void;
  /** Total files currently selected for commit */
  selectedCount?: number;
  /** Custom handler when committing selected files (auto-stages selected before commit) */
  onCommitSelected?: () => Promise<void>;
}

/** The message box grows with its text from one line up to this many. */
const MAX_LINES = 6;
/** text-ui line height and the box's vertical padding + border, in px. */
const LINE_HEIGHT = 20;
const BOX_CHROME = 14;

const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
const COMMIT_SHORTCUT = isMac ? "⌘ Enter" : "Ctrl Enter";

/** Commit message box + "Commit to <branch>" pinned to the bottom of the pane. */
export function CommitFooter({
  workspacePath,
  branch,
  stagedCount,
  busy,
  commitMsg,
  onCommitMsgChange,
  run,
  selectedCount,
  onCommitSelected,
}: CommitFooterProps) {
  const { t } = useTranslation();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Grow from 1 to MAX_LINES lines, then scroll inside the box.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const max = MAX_LINES * LINE_HEIGHT + BOX_CHROME;
    el.style.height = `${Math.min(Math.max(el.scrollHeight, LINE_HEIGHT + BOX_CHROME), max)}px`;
  }, [commitMsg]);

  const disabled =
    (selectedCount !== undefined ? selectedCount === 0 : stagedCount === 0) ||
    commitMsg.trim().length === 0 ||
    busy;

  const commit = () => {
    if (disabled) return;
    if (onCommitSelected) {
      void onCommitSelected();
    } else {
      const message = commitMsg.trim();
      run("commit", async () => {
        await useGitStore.getState().commit(workspacePath, message);
        onCommitMsgChange("");
      });
    }
  };

  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-line-subtle bg-raised p-3">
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
        rows={1}
        className={kx(
          "block w-full resize-none rounded-md border border-line bg-control px-2 py-1.5",
          "text-ui text-fg-1 placeholder:text-fg-3",
          "outline-none transition-colors duration-(--k-dur-instant) focus:border-accent-solid",
        )}
      />
      <Button
        variant="primary"
        size="lg"
        className="w-full"
        disabled={disabled}
        icon="commit"
        shortcut={COMMIT_SHORTCUT}
        onClick={commit}
      >
        <span className="min-w-0 truncate">
          {branch ? t("git.commitTo", { branch }) : t("git.commit")}
        </span>
      </Button>
    </div>
  );
}
