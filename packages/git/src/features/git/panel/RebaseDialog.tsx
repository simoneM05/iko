import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { CommitInfo, RebaseStep } from "@thock/ipc";
import { ModalShell } from "@thock/ui/components/dialogs";
import { Button, IconButton, kx } from "@thock/ui/kit/primitives";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@thock/ui/shadcn/select";

const ACTIONS = ["pick", "squash", "drop"] as const;

/** An interactive rebase: the commits in the order Git applies them, each with
 *  what to do with it. */
export function RebaseDialog({ commits, branch, onSubmit, onClose }: {
  /** Oldest first. */
  commits: readonly CommitInfo[];
  branch: string;
  onSubmit: (steps: RebaseStep[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [steps, setSteps] = useState(() => commits.map((commit) => ({ commit, action: "pick" as RebaseStep["action"] })));
  const first = steps.findIndex((step) => step.action !== "drop");
  const move = (at: number, to: number) => setSteps((old) => {
    const next = [...old];
    next.splice(to, 0, ...next.splice(at, 1));
    return next;
  });
  // Nothing before it to be put into.
  const actionOf = (at: number) => (at === first && steps[at]!.action === "squash" ? "pick" : steps[at]!.action);
  return (
    <ModalShell
      size="lg"
      label={t("gitPanel.rebaseSteps")}
      title={`${t("gitPanel.rebaseSteps").replace("…", "")}: ${branch}`}
      description={t("gitPanel.rebaseHint")}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={first < 0} onClick={() => onSubmit(steps.map(({ commit }, at) => ({ id: commit.id, action: actionOf(at) })))}>{t("gitPanel.rebaseStart")}</Button>
        </>
      }
    >
      <ol className="k-thin-scroll -mx-2 max-h-[50vh] overflow-y-auto">
        {steps.map(({ commit }, at) => {
          const action = actionOf(at);
          return (
            <li key={commit.id} className="flex h-11 items-center gap-2 rounded-[9px] px-2 hover:bg-hover">
              <Select value={action} onValueChange={(next) => setSteps((old) => old.map((step, i) => (i === at ? { ...step, action: next as RebaseStep["action"] } : step)))}>
                <SelectTrigger size="sm" aria-label={commit.summary} className="w-[104px] shrink-0"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ACTIONS.map((each) => <SelectItem key={each} value={each} disabled={each === "squash" && at <= first}>{t(`gitPanel.${each}`)}</SelectItem>)}
                </SelectContent>
              </Select>
              <span className={kx("min-w-0 flex-1 truncate", action === "drop" ? "text-fg-3 line-through" : action === "squash" ? "pl-4 text-fg-2" : "text-fg-1")}>{commit.summary}</span>
              <span className="shrink-0 font-code text-[12.5px] text-fg-3">{commit.id.slice(0, 7)}</span>
              <span className="flex shrink-0">
                <IconButton icon="collapse" size="sm" className="rotate-180" label={t("gitPanel.moveUp")} disabled={at === 0} onClick={() => move(at, at - 1)} />
                <IconButton icon="collapse" size="sm" label={t("gitPanel.moveDown")} disabled={at === steps.length - 1} onClick={() => move(at, at + 1)} />
              </span>
            </li>
          );
        })}
      </ol>
    </ModalShell>
  );
}
