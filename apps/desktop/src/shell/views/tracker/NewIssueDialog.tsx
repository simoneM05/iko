import { lazy, Suspense, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import Plus from "@thock/ui/icons/plus";
import { ipc, type GithubIssue } from "@thock/ipc/ipc";
import { TwoPartDialog } from "@thock/ui/kit/panel-page";
import { Button } from "@thock/ui/shadcn/button";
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
 * A new issue: same dialog, editor and properties as an open one, sent to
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

  const left = (
    <div className="flex flex-auto flex-col gap-4">
      {/* Radix focuses the dialog's first field by itself: this one. */}
      <input
        ref={title}
        autoFocus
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
        className="w-full rounded-md bg-transparent text-[27px] leading-[1.25] font-semibold tracking-[-0.02em] text-fg-1 outline-none placeholder:text-panel-dim"
      />
      {error && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {t(error)}
        </p>
      )}
      <Suspense fallback={<Skeleton className="h-56" />}>
        <MarkdownEditor
          value={body}
          label={t("views.tracker.description")}
          placeholder={t("views.tracker.bodyPlaceholder")}
          onChange={setBody}
          onSubmit={() => void create()}
          className="min-h-56"
        />
      </Suspense>
      {leaving && (
        <div className="sticky bottom-0 z-2 flex flex-wrap items-center gap-2 rounded-xl border bg-popover px-3 py-2 shadow-md">
          <UnsavedPrompt onDiscard={props.onClose} onKeep={() => setLeaving(false)} />
        </div>
      )}
    </div>
  );

  return (
    <TwoPartDialog
      open
      size="issue"
      label={t("views.tracker.newIssue")}
      onOpenChange={(open) => !open && close()}
      onEscapeKeyDown={(e) => {
        if (!leaving) return;
        setLeaving(false);
        e.preventDefault();
      }}
      left={left}
      right={
        <>
          <Button className="mb-3 h-[42px] w-full rounded-xl" title={t("views.tracker.createHint")} disabled={creating} onClick={() => void create()}>
            {creating ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <Plus />}
            {t(creating ? "views.tracker.creating" : "views.tracker.create")}
          </Button>
          <IssueProperties draft path={props.path} issue={draft} index={props.index} canEdit edit={edit} onOpen={() => {}} onError={setError} />
        </>
      }
    />
  );
}
