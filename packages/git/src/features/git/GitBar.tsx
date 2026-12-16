import { useTranslation } from "react-i18next";
import CloudDownload from "lucide-react/dist/esm/icons/cloud-download";
import CloudUpload from "lucide-react/dist/esm/icons/cloud-upload";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import { ActionFeedbackIcon, useActionFeedback, type ActionFeedback } from "@thock/ui/components/base/action-feedback";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import type { BranchInfo, GitStatus } from "@thock/ipc";
import { BranchControl } from "./BranchControl";
import { useGitStore } from "./store";

interface GitBarProps {
  workspacePath: string;
  status: GitStatus | undefined;
  branches: BranchInfo[] | undefined;
  pending: Record<string, true>;
  run: (key: string, action: () => Promise<unknown>) => void;
  creatingBranch: boolean;
  onCreatingBranchChange: (creating: boolean) => void;
}

/** The repository itself, whatever tab is open: its branch, and what goes to
 *  and comes from the remote. */
export function GitBar({ workspacePath, status, branches, pending, run, creatingBranch, onCreatingBranchChange }: GitBarProps) {
  const { t } = useTranslation();
  // Only the round arrows spin: a spinning cloud reads as a glitch.
  const fetchAction = useActionFeedback({ spin: true });
  const pullAction = useActionFeedback();
  const pushAction = useActionFeedback();
  const git = useGitStore.getState;
  const unpublished = status !== undefined && status.ahead === undefined;
  return (
    <div className="@container flex h-10 shrink-0 items-center gap-0.5 border-b border-line-subtle px-2">
      <div className="mr-auto flex min-w-0 flex-1 items-center">
        <BranchControl
          workspacePath={workspacePath}
          branch={status?.branch}
          branches={branches}
          busy={pending.createBranch === true}
          run={run}
          creating={creatingBranch}
          onCreatingChange={onCreatingBranchChange}
        />
      </div>
      {!creatingBranch && (
        <>
          <RemoteButton
            icon={RefreshCw}
            spin
            label={t("git.fetch")}
            hint={t("git.fetchHint")}
            feedback={fetchAction.feedback}
            disabled={pending.fetch === true}
            onClick={() => run("fetch", () => fetchAction.start(() => git().fetch(workspacePath)))}
          />
          <RemoteButton
            icon={CloudDownload}
            label={t("git.pull")}
            hint={t("git.pullHint", { count: status?.behind ?? 0 })}
            count={status?.behind}
            feedback={pullAction.feedback}
            disabled={pending.pull === true}
            onClick={() => run("pull", () => pullAction.start(() => git().pull(workspacePath)))}
          />
          <RemoteButton
            icon={CloudUpload}
            label={t(unpublished ? "git.publish" : "git.push")}
            hint={unpublished ? t("git.publishHint") : t("git.pushHint", { count: status?.ahead ?? 0 })}
            count={status?.ahead}
            feedback={pushAction.feedback}
            disabled={pending.push === true}
            onClick={() => run("push", () => pushAction.start(() => git().push(workspacePath)))}
          />
        </>
      )}
    </div>
  );
}

/** Its name where there is room, how many commits wait when any do, and a
 *  check after it worked. */
function RemoteButton({ icon, spin, label, hint, count = 0, feedback, disabled, onClick }: {
  icon: typeof RefreshCw;
  spin?: boolean;
  label: string;
  hint: string;
  count?: number;
  feedback: ActionFeedback;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <ToolButton
      size="sm"
      aria-label={label}
      title={hint}
      className={count > 0 ? "w-auto gap-1.5 px-1.5 text-fg-1" : "w-auto gap-1.5 px-1.5"}
      disabled={disabled}
      onClick={onClick}
    >
      <ActionFeedbackIcon icon={icon} feedback={feedback} spin={spin} iconClassName="size-3.5" />
      <span className="hidden text-small @[26rem]:inline">{label}</span>
      {count > 0 && <span className="k-tnum text-small">{count}</span>}
    </ToolButton>
  );
}
