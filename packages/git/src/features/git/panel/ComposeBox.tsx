import { useRef } from "react";
import { useTranslation } from "react-i18next";
import ChevronDown from "@thock/ui/icons/chevron-down";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import Pencil from "@thock/ui/icons/pencil";
import Sparkles from "@thock/ui/icons/sparkles";
import Upload from "@thock/ui/icons/upload";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { Button } from "@thock/ui/kit/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@thock/ui/shadcn/dropdown-menu";
import { COMMIT_SHORTCUT, useGrowingText } from "../message-box";

/** Vertical padding of the text. */
const CHROME = 14;

interface ComposeBoxProps {
  message: string;
  onMessageChange: (message: string) => void;
  /** How many files the commit takes. */
  count: number;
  /** A commit is in flight. */
  busy: boolean;
  onCommit: (push: boolean) => void;
  /** Puts the files in the last commit. */
  onAmend?: () => void;
  writing: boolean;
  /** False with no file, or with words the user wrote. */
  canWrite: boolean;
  onWrite: () => void;
  onStopWriting: () => void;
}

/** The commit being written. */
export function ComposeBox(props: ComposeBoxProps) {
  const { message, count, busy, writing, canWrite } = props;
  const { t } = useTranslation();
  const text = useRef<HTMLTextAreaElement>(null);
  useGrowingText(text, message, 2, CHROME);
  const disabled = count === 0 || message.trim() === "" || busy || writing;
  const commit = () => {
    if (!disabled) props.onCommit(false);
  };
  const writeLabel = writing ? t("gitPanel.stopWriting") : canWrite || count === 0 ? t("gitPanel.write") : t("gitPanel.writeNeedsRoom");
  return (
        <div className="rounded-[14px] bg-fg-1/5 focus-within:bg-fg-1/7">
          <textarea
            ref={text}
            value={message}
            onChange={(event) => props.onMessageChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
              event.preventDefault();
              commit();
            }}
            rows={2}
            placeholder={t("git.commitMessage")}
            aria-label={t("git.commitMessage")}
            className="k-thin-scroll block w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-[13.5px] leading-5 text-foreground outline-none placeholder:text-muted-foreground"
          />
          <div className="flex h-[42px] items-center gap-1 pr-1.5 pl-1.5">
            <ToolButton aria-label={writeLabel} title={writeLabel} disabled={!writing && !canWrite} onClick={writing ? props.onStopWriting : props.onWrite}>
              {writing ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <Sparkles aria-hidden className="size-4" />}
            </ToolButton>
            <Button
              variant="primary"
              className="ml-auto h-[30px] shrink-0 rounded-r-none px-3"
              disabled={disabled}
              title={count === 0 ? t("git.pickFiles") : COMMIT_SHORTCUT}
              aria-keyshortcuts="Control+Enter Meta+Enter"
              onClick={commit}
            >
              {busy ? <><LoaderCircle aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />{t("gitPanel.doing.commit")}</> : t("git.commit")}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="primary" className="-ml-[3px] h-[30px] shrink-0 rounded-l-none px-1.5" disabled={count === 0 || busy || writing} aria-label={t("git.commitOptions")}>
                  <ChevronDown aria-hidden className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={disabled} onSelect={() => props.onCommit(true)}>
                  <Upload aria-hidden />
                  {t("gitPanel.commitAndPush")}
                </DropdownMenuItem>
                {props.onAmend && (
                  <DropdownMenuItem onSelect={props.onAmend}>
                    <Pencil aria-hidden />
                    {t("gitPanel.amend")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
  );
}
