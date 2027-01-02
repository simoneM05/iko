import { useRef } from "react";
import { useTranslation } from "react-i18next";
import ChevronDown from "@thock/ui/icons/chevron-down";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import Sparkles from "@thock/ui/icons/sparkles";
import Upload from "@thock/ui/icons/upload";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { Button, Icon, kx } from "@thock/ui/kit/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@thock/ui/shadcn/dropdown-menu";
import { COMMIT_SHORTCUT, useGrowingText } from "../message-box";
import { DraftDot } from "./LineGraph";
import { ROW_LEFT } from "./rail";
import { Stats } from "./Stats";

/** Vertical padding of the text. */
const CHROME = 14;

interface PanelComposeProps {
  message: string;
  onMessageChange: (message: string) => void;
  /** The files the commit takes, and their lines. */
  count: number;
  additions: number;
  deletions: number;
  /** A commit is in flight. */
  busy: boolean;
  /** Named beside the button when the panel looks at another worktree. */
  branch?: string;
  onCommit: (push: boolean) => void;
  /** The list of files under the box is folded. */
  folded: boolean;
  onToggleFolded: () => void;
  writing: boolean;
  /** False with no file, or with words the user wrote. */
  canWrite: boolean;
  onWrite: () => void;
  onStopWriting: () => void;
  /** The line goes on down to the last commit. */
  rail: boolean;
}

/** The commit being written in the panel of a chat: the first dot of the line. */
export function PanelCompose(props: PanelComposeProps) {
  const { message, count, busy, writing, canWrite } = props;
  const { t } = useTranslation();
  const text = useRef<HTMLTextAreaElement>(null);
  useGrowingText(text, message, 1, CHROME);
  const disabled = count === 0 || message.trim() === "" || busy || writing;
  const commit = () => {
    if (!disabled) props.onCommit(false);
  };
  const writeLabel = writing ? t("gitPanel.stopWriting") : canWrite || count === 0 ? t("gitPanel.write") : t("gitPanel.writeNeedsRoom");
  return (
    <div className="relative" style={{ paddingLeft: ROW_LEFT - 2 }}>
      {props.rail && <DraftDot />}
      <div className="pt-0.5 pr-1 pb-2">
        <div className="rounded-[14px] bg-(--k-glass-hover) shadow-[inset_0_0_0_1px_var(--k-glass-line)] focus-within:shadow-[inset_0_0_0_1px_var(--k-tray-field-focus)]">
          <textarea
            ref={text}
            value={message}
            onChange={(event) => props.onMessageChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
              event.preventDefault();
              commit();
            }}
            rows={1}
            placeholder={t("git.commitMessage")}
            aria-label={t("git.commitMessage")}
            className="k-thin-scroll block w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-[13.5px] leading-5 text-foreground outline-none placeholder:text-muted-foreground"
          />
          <div className="flex h-[42px] items-center gap-1 pr-1.5 pl-1.5">
            <ToolButton aria-label={writeLabel} title={writeLabel} disabled={!writing && !canWrite} onClick={writing ? props.onStopWriting : props.onWrite}>
              {writing ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <Sparkles aria-hidden className="size-4" />}
            </ToolButton>
            <PlainButton
              aria-expanded={!props.folded}
              title={t(props.folded ? "gitPanel.showFiles" : "gitPanel.hideFiles")}
              onClick={props.onToggleFolded}
              className="flex h-7 min-w-0 items-center gap-1.5 rounded-lg px-1.5 text-[12.5px] text-muted-foreground hover:bg-(--k-glass-hover) hover:text-foreground"
            >
              <span className="k-tnum truncate">{t("git.fileCount", { count })}</span>
              <Stats additions={props.additions} deletions={props.deletions} />
              <ChevronDown aria-hidden className={kx("size-3 shrink-0", props.folded && "-rotate-90")} />
            </PlainButton>
            {props.branch && (
              <span title={props.branch} className="ml-auto flex min-w-0 items-center gap-1 pr-1 text-[12.5px] text-muted-foreground">
                <Icon name="branch" size="inline" />
                <span className="truncate">{props.branch}</span>
              </span>
            )}
            <Button
              variant="primary"
              className={kx(!props.branch && "ml-auto", "h-[30px] shrink-0 rounded-r-none px-3")}
              disabled={disabled}
              title={count === 0 ? t("git.pickFiles") : COMMIT_SHORTCUT}
              aria-keyshortcuts="Control+Enter Meta+Enter"
              onClick={commit}
            >
              {t("git.commit")}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="primary" className="-ml-[3px] h-[30px] shrink-0 rounded-l-none px-1.5" disabled={disabled} aria-label={t("git.commitOptions")}>
                  <ChevronDown aria-hidden className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => props.onCommit(true)}>
                  <Upload aria-hidden />
                  {t("gitPanel.commitAndPush")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>
    </div>
  );
}
