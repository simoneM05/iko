import { lazy, Suspense, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import LoaderCircle from "lucide-react/dist/esm/icons/loader-circle";
import Plus from "lucide-react/dist/esm/icons/plus";
import { ipc, type GithubIssue } from "@thock/ipc/ipc";
import { Button } from "@thock/ui/shadcn/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@thock/ui/shadcn/dialog";
import { Input } from "@thock/ui/shadcn/input";
import { Skeleton } from "@thock/ui/shadcn/skeleton";
import { errorKey } from "./errors";
import { IssueProperties } from "./IssueProperties";
import type { IssueIndex } from "./map";
import { UnsavedPrompt } from "./UnsavedPrompt";
import type { IssueEdit } from "./use-issue-edit";

const MarkdownEditor = lazy(() => import("./MarkdownEditor"));

/** Number 0 is never a real issue: the properties are those of a draft. */
const DRAFT: GithubIssue = {
  number: 0,
  title: "",
  url: "",
  closed: false,
  labels: [],
  assignees: [],
  comments: 0,
  createdAt: "",
  updatedAt: "",
  parent: null,
  blockedBy: [],
  subTotal: 0,
  subDone: 0,
  issueType: null,
};

/**
 * A new issue: same layout, editor and properties as an open one, sent to
 * GitHub all at once. A refusal keeps everything that was written.
 */
export function NewIssueDialog(props: {
  path: string;
  repo: string;
  index: IssueIndex;
  onClose: () => void;
  /** `linked` is false when the issue exists but a relation was refused. */
  onCreated: (issue: GithubIssue, linked: boolean) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(DRAFT);
  const [body, setBody] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const title = useRef<HTMLInputElement>(null);
  // The properties' changes stay here until the issue is created.
  const change = async (_: unknown, patch: Partial<GithubIssue>) => {
    setDraft((d) => ({ ...d, ...patch }));
    return true;
  };
  const edit: IssueEdit = { saving: creating, saved: false, update: change, relate: change, comment: async () => false };

  const written = draft.title.trim() !== "" || body.trim() !== "";
  const close = () => {
    if (creating) return;
    if (written) setLeaving(true);
    else props.onClose();
  };
  const create = async () => {
    if (creating) return;
    if (!draft.title.trim()) {
      setError("views.tracker.empty_title");
      title.current?.focus();
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const { number, linked } = await ipc.gitGithubIssueCreate(props.path, {
        title: draft.title,
        body,
        labels: draft.labels.map((l) => l.name),
        assignees: draft.assignees,
        issueType: draft.issueType,
        parent: draft.parent,
        blockedBy: draft.blockedBy,
      });
      const now = new Date().toISOString();
      const relations = linked ? {} : { parent: null, blockedBy: [] };
      props.onCreated(
        { ...draft, ...relations, number, title: draft.title.trim(), url: `https://github.com/${props.repo}/issues/${number}`, createdAt: now, updatedAt: now },
        linked,
      );
    } catch (e) {
      setError(errorKey(e));
      setCreating(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="flex max-h-[88vh] flex-col gap-0 p-0 sm:max-w-5xl"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          title.current?.focus();
        }}
        onEscapeKeyDown={(e) => {
          if (!leaving) return;
          setLeaving(false);
          e.preventDefault();
        }}
      >
        <DialogHeader className="gap-1 border-b px-6 pt-5 pb-4 text-left">
          <DialogTitle>{t("views.tracker.newIssue")}</DialogTitle>
          <DialogDescription>{props.repo}</DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="border-b border-destructive/40 bg-destructive/10 px-6 py-2 text-sm text-destructive">
            {t(error)}
          </p>
        )}
        <div className="grid min-h-0 flex-auto grid-cols-1 overflow-y-auto md:grid-cols-[minmax(0,1fr)_320px] md:overflow-hidden">
          <div className="flex min-h-0 flex-col gap-4 p-6 md:overflow-y-auto">
            <Input
              ref={title}
              value={draft.title}
              aria-label={t("views.tracker.titleLabel")}
              placeholder={t("views.tracker.titleLabel")}
              onChange={(e) => {
                const next = e.target.value;
                setDraft((d) => ({ ...d, title: next }));
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void create();
              }}
              className="h-10 text-base font-medium md:text-base"
            />
            <Suspense fallback={<Skeleton className="h-[42vh] min-h-56" />}>
              <MarkdownEditor
                value={body}
                label={t("views.tracker.description")}
                placeholder={t("views.tracker.bodyPlaceholder")}
                onChange={setBody}
                onSubmit={() => void create()}
                className="h-[42vh] min-h-56"
              />
            </Suspense>
          </div>
          <aside className="min-w-0 border-t bg-muted/20 p-4 md:overflow-y-auto md:border-t-0 md:border-l">
            <IssueProperties draft path={props.path} issue={draft} index={props.index} canEdit edit={edit} onOpen={() => {}} onError={setError} />
          </aside>
        </div>
        <DialogFooter className="items-center border-t px-6 py-3">
          {leaving ? (
            <UnsavedPrompt onDiscard={props.onClose} onKeep={() => setLeaving(false)} />
          ) : (
            <>
              <span className="mr-auto text-xs text-muted-foreground">{t("views.tracker.createHint")}</span>
              <Button variant="ghost" size="sm" disabled={creating} onClick={close}>
                {t("common.cancel")}
              </Button>
              <Button size="sm" disabled={creating} onClick={() => void create()}>
                {creating ? <LoaderCircle className="animate-spin" /> : <Plus />}
                {t(creating ? "views.tracker.creating" : "views.tracker.create")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
