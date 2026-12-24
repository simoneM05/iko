import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import MessageSquarePlus from "lucide-react/dist/esm/icons/message-square-plus";
import TriangleAlert from "lucide-react/dist/esm/icons/triangle-alert";
import { ipc, type GithubIssue, type GithubIssueDetail } from "@thock/ipc/ipc";
import { Button } from "@thock/ui/shadcn/button";
import { Checkbox } from "@thock/ui/shadcn/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@thock/ui/shadcn/dialog";
import { RadioGroup, RadioGroupItem } from "@thock/ui/shadcn/radio-group";
import { errorKey } from "./errors";
import { openBlockers, type IssueIndex } from "./map";
import { IssueRef } from "./parts";
import { recallOneOf, remember } from "./prefs";
import { WORK_MODES, workPrompt, type WorkMode } from "./work-prompt";

/**
 * Before a conversation about an issue: what the AI should do first and what
 * it gets to read. Says when the issue still waits on others. The message is
 * then in the new conversation's field, for the user to read and send.
 */
export function WorkDialog(props: {
  path: string;
  issue: GithubIssue;
  index: IssueIndex;
  onOpen: (n: number) => void;
  onClose: () => void;
  onStart: (text: string) => void;
}) {
  const { t } = useTranslation();
  const { path, issue, index } = props;
  const id = useId();
  const [mode, setMode] = useState<WorkMode>(() => recallOneOf("work", WORK_MODES, "plan"));
  const [comments, setComments] = useState(true);
  const [detail, setDetail] = useState<GithubIssueDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const waits = openBlockers(issue, index);

  useEffect(() => {
    let live = true;
    ipc
      .gitGithubIssue(path, issue.number)
      .then((d) => live && setDetail(d))
      .catch((e) => live && setError(errorKey(e)));
    return () => {
      live = false;
    };
  }, [path, issue.number]);

  const start = () => {
    if (!detail) return;
    remember("work", mode);
    props.onStart(workPrompt(t, issue, detail, index, { mode, comments }));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("views.tracker.workOn.title", { number: issue.number })}</DialogTitle>
          <DialogDescription className="line-clamp-2">{issue.title}</DialogDescription>
        </DialogHeader>
        {waits.length > 0 && (
          <div className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="min-w-0">
              <p>{t("views.tracker.workOn.waits")}</p>
              <ul role="list">
                {waits.map((n) => (
                  <li key={n} className="-ml-1 flex min-w-0">
                    <IssueRef number={n} issue={index.byNumber.get(n)} withTitle onOpen={props.onOpen} />
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
        <RadioGroup value={mode} onValueChange={(v) => setMode(v as WorkMode)} aria-label={t("views.tracker.workOn.mode")} className="gap-2">
          {WORK_MODES.map((m) => (
            <label
              key={m}
              className="flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors duration-100 hover:bg-accent/50 has-data-[state=checked]:border-primary has-data-[state=checked]:bg-accent"
            >
              <RadioGroupItem value={m} className="mt-0.5" aria-describedby={`${id}-${m}`} aria-label={t(`views.tracker.workOn.${m}`)} />
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-medium">{t(`views.tracker.workOn.${m}`)}</span>
                <span id={`${id}-${m}`} className="text-xs leading-5 text-muted-foreground">
                  {t(`views.tracker.workOn.${m}Help`)}
                </span>
              </span>
            </label>
          ))}
        </RadioGroup>
        {detail && detail.comments.length > 0 && (
          <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
            <Checkbox checked={comments} onCheckedChange={(on) => setComments(on === true)} />
            {t("views.tracker.workOn.comments", { count: detail.comments.length })}
          </label>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {t(error)}
          </p>
        )}
        <DialogFooter className="items-center">
          <span className="mr-auto text-xs text-muted-foreground">{t("views.tracker.workOn.notSent")}</span>
          <Button variant="ghost" size="sm" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button size="sm" disabled={!detail} onClick={start}>
            <MessageSquarePlus />
            {t("views.tracker.workOn.start")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
