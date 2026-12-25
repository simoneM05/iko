import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Archive from "lucide-react/dist/esm/icons/archive";
import ArrowDown from "lucide-react/dist/esm/icons/arrow-down";
import ArrowUp from "lucide-react/dist/esm/icons/arrow-up";
import CheckCheck from "lucide-react/dist/esm/icons/check-check";
import Ellipsis from "lucide-react/dist/esm/icons/ellipsis";
import List from "lucide-react/dist/esm/icons/list";
import ListTree from "lucide-react/dist/esm/icons/list-tree";
import ListX from "lucide-react/dist/esm/icons/list-x";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import Search from "lucide-react/dist/esm/icons/search";
import Undo2 from "lucide-react/dist/esm/icons/undo-2";
import type { BranchInfo, GitStatus } from "@thock/ipc";
import { ActionFeedbackIcon, useActionFeedback } from "@thock/ui/components/base/action-feedback";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@thock/ui/shadcn/dropdown-menu";
import { BranchControl } from "../BranchControl";
import { useGitStore } from "../store";
import type { ViewMode } from "./rows";

interface PanelHeaderProps {
  repoPath: string;
  /** Name of a repository inside the project that the panel followed. */
  followed?: string;
  status: GitStatus | undefined;
  branches: BranchInfo[] | undefined;
  pending: Record<string, true>;
  run: (key: string, action: () => Promise<unknown>) => void;
  creatingBranch: boolean;
  onCreatingBranchChange: (creating: boolean) => void;
  searching: boolean;
  onToggleSearch: () => void;
  view: ViewMode;
  onToggleView: () => void;
  /** Absent when there is nothing to choose, or to discard. */
  onSelectAll?: () => void;
  onDeselectAll?: () => void;
  onDiscardAll?: () => void;
  onOpenStash: () => void;
}

/** The branch and what goes to and from the remote, then the list's tools. */
export function PanelHeader(props: PanelHeaderProps) {
  const { repoPath, status, pending, run, view } = props;
  const { t } = useTranslation();
  const pull = useActionFeedback();
  const push = useActionFeedback();
  const fetched = useActionFeedback({ spin: true });
  const git = useGitStore.getState;
  const { ahead, behind } = status ?? {};
  const unpublished = status !== undefined && ahead === undefined;
  return (
    <div className="flex h-[46px] shrink-0 items-center gap-0.5 pt-1 pr-2.5 pl-3.5">
      <div className="mr-auto flex min-w-0 flex-1 items-center gap-1">
        <BranchControl
          heading
          workspacePath={repoPath}
          branch={status?.branch}
          branches={props.branches}
          busy={pending.createBranch === true}
          run={run}
          creating={props.creatingBranch}
          onCreatingChange={props.onCreatingBranchChange}
        />
        {props.followed && !props.creatingBranch && (
          <span title={repoPath} className="max-w-24 min-w-0 truncate rounded-md bg-(--k-glass-hover) px-1.5 text-small text-muted-foreground">{props.followed}</span>
        )}
      </div>
      {!props.creatingBranch && (
        <>
          <ToolButton
            aria-label={t("git.pull")}
            title={behind ? t("git.pullHint", { count: behind }) : t("git.pull")}
            className="w-auto gap-1.5 px-2"
            disabled={!status || unpublished || pending.pull === true}
            onClick={() => run("pull", () => pull.start(() => git().pull(repoPath)))}
          >
            <ActionFeedbackIcon icon={ArrowDown} feedback={pull.feedback} iconClassName="size-3.5" />
            <Count of={behind} />
          </ToolButton>
          <ToolButton
            aria-label={t(unpublished ? "git.publish" : "git.push")}
            title={unpublished ? t("git.publishHint") : ahead ? t("git.pushHint", { count: ahead }) : t("git.push")}
            className="w-auto gap-1.5 px-2"
            disabled={!status || pending.push === true}
            onClick={() => run("push", () => push.start(() => git().push(repoPath)))}
          >
            <ActionFeedbackIcon icon={ArrowUp} feedback={push.feedback} iconClassName="size-3.5" />
            {!unpublished && <Count of={ahead} />}
          </ToolButton>
          <ToolButton aria-label={t("gitPanel.find")} title={t("gitPanel.find")} aria-pressed={props.searching} active={props.searching} onClick={props.onToggleSearch}>
            <Search aria-hidden className="size-4" />
          </ToolButton>
          <ToolButton
            aria-label={t(view === "tree" ? "git.viewAsList" : "git.viewAsTree")}
            title={t(view === "tree" ? "git.viewAsList" : "git.viewAsTree")}
            onClick={props.onToggleView}
          >
            {view === "tree" ? <List aria-hidden className="size-4" /> : <ListTree aria-hidden className="size-4" />}
          </ToolButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <ToolButton aria-label={t("git.moreActions")} title={t("git.moreActions")}>
                <ActionFeedbackIcon icon={fetched.feedback === "idle" ? Ellipsis : RefreshCw} feedback={fetched.feedback} spin iconClassName="size-4" />
              </ToolButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <Item icon={<RefreshCw aria-hidden />} disabled={pending.fetch} onSelect={() => run("fetch", () => fetched.start(() => git().fetch(repoPath)))}>{t("git.fetch")}</Item>
              <DropdownMenuSeparator />
              <Item icon={<CheckCheck aria-hidden />} disabled={!props.onSelectAll} onSelect={props.onSelectAll}>{t("gitPanel.selectAll")}</Item>
              <Item icon={<ListX aria-hidden />} disabled={!props.onDeselectAll} onSelect={props.onDeselectAll}>{t("gitPanel.deselectAll")}</Item>
              <DropdownMenuSeparator />
              <Item icon={<Archive aria-hidden />} onSelect={props.onOpenStash}>{t("gitPanel.stash")}</Item>
              <Item icon={<Undo2 aria-hidden />} danger disabled={!props.onDiscardAll} onSelect={props.onDiscardAll}>{t("git.discardAll")}</Item>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </div>
  );
}

const Count = ({ of = 0 }: { of?: number }) => <span className="k-tnum text-small font-normal">{of}</span>;

function Item({ icon, danger, disabled, onSelect, children }: { icon: ReactNode; danger?: boolean; disabled?: boolean; onSelect?: () => void; children: ReactNode }) {
  return (
    <DropdownMenuItem variant={danger ? "destructive" : "default"} disabled={disabled} onSelect={onSelect}>
      {icon}
      {children}
    </DropdownMenuItem>
  );
}
