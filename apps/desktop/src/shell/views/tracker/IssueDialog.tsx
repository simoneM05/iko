import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Check from "@thock/ui/icons/check";
import CircleCheck from "@thock/ui/icons/circle-check";
import ExternalLink from "@thock/ui/icons/external-link";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import MessageSquare from "@thock/ui/icons/message-square";
import MessageSquarePlus from "@thock/ui/icons/message-square-plus";
import Pencil from "@thock/ui/icons/pencil";
import RotateCcw from "@thock/ui/icons/rotate-ccw";
import { ipc, type GithubIssue, type GithubIssueDetail } from "@thock/ipc/ipc";
import { openLink } from "@thock/workbench/features/site/open-link";
import { Button } from "@thock/ui/shadcn/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@thock/ui/shadcn/dialog";
import { Skeleton } from "@thock/ui/shadcn/skeleton";
import { errorKey } from "./errors";
import { IssueMarkdown } from "./IssueMarkdown";
import { IssueProperties } from "./IssueProperties";
import type { IssueIndex } from "./map";
import { toggleTask } from "./markdown-edit";
import { People } from "./parts";
import { UnsavedPrompt } from "./UnsavedPrompt";
import { useIssueEdit } from "./use-issue-edit";

// The editor library is large and only needed to write.
const MarkdownEditor = lazy(() => import("./MarkdownEditor"));

const when = (iso: string, lang: string) => (iso ? new Date(iso).toLocaleDateString(lang, { day: "numeric", month: "short", year: "numeric" }) : "");

/**
 * One issue without leaving Thock. Left: title, description and comments;
 * right: its properties. With the gh login everything is edited where it is
 * read: click the title, double-click the description (or its button), click a
 * property, tick a box. The footer closes the issue and says when a change was
 * saved. Text not saved yet is never dropped without asking.
 */
export function IssueDialog(props: {
  path: string;
  issue: GithubIssue;
  index: IssueIndex;
  canEdit: boolean;
  onOpen: (number: number) => void;
  onClose: () => void;
  onChanged: (number: number, patch: Partial<GithubIssue>) => void;
  /** Leaves the dialog for the one that starts a conversation about it. */
  onWork: (number: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const { path, issue, canEdit } = props;
  const [detail, setDetail] = useState<GithubIssueDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [titleOpen, setTitleOpen] = useState(false);
  const [body, setBody] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  /** What to do once the user agrees to lose unsaved text. */
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const edit = useIssueEdit({ path, issue, onChanged: props.onChanged, onError: setError });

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

  const bodyChanged = body !== null && body !== detail?.body;
  const unsaved = bodyChanged || comment.trim() !== "";
  const leave = (action: () => void) => (unsaved ? setLeaving(() => action) : action());
  // The Browser panel is behind this dialog.
  const opened = () => leave(props.onClose);

  const saveBody = async () => {
    if (body === null) return;
    if (!bodyChanged || (await edit.update({ body }, {}))) {
      setDetail((d) => d && { ...d, body });
      setBody(null);
    }
  };
  const tick = async (offset: number) => {
    const next = detail && toggleTask(detail.body, offset);
    if (next && (await edit.update({ body: next }, {}))) setDetail((d) => d && { ...d, body: next });
  };
  const sendComment = async () => {
    const text = comment.trim();
    if (!text || !(await edit.comment(text))) return;
    setDetail((d) => d && { ...d, comments: [...d.comments, { author: "", body: text, createdAt: new Date().toISOString() }] });
    setComment("");
  };

  return (
    <Dialog open onOpenChange={(open) => !open && leave(props.onClose)}>
      <DialogContent
        className="flex max-h-[88vh] flex-col gap-0 p-0 sm:max-w-5xl"
        // Focus the dialog, not the title: it is a button and would look chosen.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
        onEscapeKeyDown={(e) => {
          // Esc leaves the innermost edit first; a changed description stays.
          if (titleOpen) setTitleOpen(false);
          else if (leaving) setLeaving(null);
          else if (body !== null && !bodyChanged) setBody(null);
          else return;
          e.preventDefault();
        }}
      >
        <DialogHeader className="gap-1 border-b px-6 pt-5 pb-4 text-left">
          <div className="pr-8">
            <EditableTitle
              title={issue.title}
              canEdit={canEdit}
              open={titleOpen}
              onOpen={setTitleOpen}
              onSave={(title) => edit.update({ title }, { title })}
            />
          </div>
          <DialogDescription>
            <span className="tabular-nums">#{issue.number}</span>
            {" · "}
            {detail
              ? t("views.tracker.openedBy", { author: detail.author, date: when(detail.createdAt, i18n.language) })
              : t("views.tracker.updated", { date: when(issue.updatedAt, i18n.language) })}
          </DialogDescription>
        </DialogHeader>

        {/* Outside the scrolling columns: a refusal shows wherever the change was made. */}
        {error && (
          <p role="alert" className="border-b border-destructive/40 bg-destructive/10 px-6 py-2 text-sm text-destructive">
            {t(error)}
          </p>
        )}

        {/* flex-auto, not flex-1: in a fit-height dialog WebKit collapses a zero basis. */}
        <div className="grid min-h-0 flex-auto grid-cols-1 overflow-y-auto md:grid-cols-[minmax(0,1fr)_320px] md:overflow-hidden">
          <div className="flex min-h-0 flex-col gap-6 p-6 md:overflow-y-auto">
            <section className="flex flex-col gap-2">
              <div className="flex min-h-8 items-center justify-between">
                <h3 className="text-sm font-medium">{t("views.tracker.description")}</h3>
                {canEdit && detail && body === null && (
                  <Button variant="outline" size="sm" onClick={() => setBody(detail.body)}>
                    <Pencil />
                    {t("views.tracker.editBody")}
                  </Button>
                )}
              </div>
              {body !== null ? (
                <>
                  <Suspense fallback={<Skeleton className="h-[46vh] min-h-64" />}>
                    <MarkdownEditor
                      autoFocus
                      value={body}
                      label={t("views.tracker.description")}
                      onChange={setBody}
                      onSubmit={() => void saveBody()}
                      className="h-[46vh] min-h-64"
                    />
                  </Suspense>
                  <div className="flex items-center justify-end gap-2">
                    <span className="mr-auto text-xs text-muted-foreground">{t("views.tracker.saveHint")}</span>
                    <Button variant="ghost" size="sm" onClick={() => setBody(null)}>
                      {t("common.cancel")}
                    </Button>
                    <Button size="sm" disabled={edit.saving} onClick={() => void saveBody()}>
                      <Check />
                      {t("views.tracker.save")}
                    </Button>
                  </div>
                </>
              ) : !detail ? (
                !error && (
                  <div className="grid gap-2" aria-busy>
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-2/3" />
                  </div>
                )
              ) : (
                <div onDoubleClick={() => canEdit && setBody(detail.body)}>
                  {detail.body.trim() ? (
                    <IssueMarkdown text={detail.body} onOpened={opened} onTask={canEdit && !edit.saving ? (offset) => void tick(offset) : undefined} />
                  ) : (
                    <p className="text-sm text-muted-foreground">{t("views.tracker.noDescription")}</p>
                  )}
                </div>
              )}
            </section>

            {detail && (
              <section className="flex flex-col gap-3 border-t pt-5">
                <h3 className="text-sm font-medium">{t("views.tracker.commentsTitle", { count: Math.max(issue.comments, detail.comments.length) })}</h3>
                {issue.comments > detail.comments.length && (
                  <p className="text-sm text-muted-foreground">{t("views.tracker.latestComments", { count: detail.comments.length })}</p>
                )}
                {detail.comments.map((c, i) => (
                  <article key={i} className="flex flex-col gap-0.5">
                    <header className="flex items-center gap-2 text-sm">
                      {c.author ? <People logins={[c.author]} className="font-medium" /> : <span className="font-medium">{t("views.tracker.you")}</span>}
                      <time className="text-muted-foreground" dateTime={c.createdAt}>
                        {when(c.createdAt, i18n.language)}
                      </time>
                    </header>
                    <IssueMarkdown text={c.body} onOpened={opened} />
                  </article>
                ))}
                {canEdit && (
                  <>
                    <Suspense fallback={<Skeleton className="h-28" />}>
                      <MarkdownEditor
                        value={comment}
                        placeholder={t("views.tracker.commentPlaceholder")}
                        label={t("views.tracker.commentPlaceholder")}
                        onChange={setComment}
                        onSubmit={() => void sendComment()}
                        className="min-h-20"
                      />
                    </Suspense>
                    <Button size="sm" className="self-end" disabled={edit.saving || !comment.trim()} onClick={() => void sendComment()}>
                      <MessageSquare />
                      {t("views.tracker.comment")}
                    </Button>
                  </>
                )}
              </section>
            )}
          </div>

          <aside className="min-w-0 border-t bg-muted/20 p-4 md:overflow-y-auto md:border-t-0 md:border-l">
            <IssueProperties
              path={path}
              issue={issue}
              index={props.index}
              canEdit={canEdit}
              edit={edit}
              onOpen={(n) => leave(() => props.onOpen(n))}
              onError={setError}
            />
            {!canEdit && <p className="mt-4 text-xs leading-5 text-muted-foreground">{t("views.tracker.readOnlyHint")}</p>}
          </aside>
        </div>

        <DialogFooter className="items-center border-t px-6 py-3">
          {leaving ? (
            <UnsavedPrompt onDiscard={leaving} onKeep={() => setLeaving(null)} />
          ) : (
            <>
              <span aria-live="polite" className="mr-auto flex items-center gap-1.5 text-sm text-muted-foreground">
                {edit.saving ? (
                  <>
                    <LoaderCircle aria-hidden className="size-4 animate-spin" />
                    {t("views.tracker.saving")}
                  </>
                ) : (
                  edit.saved && (
                    <>
                      <Check aria-hidden className="size-4" />
                      {t("views.tracker.saved")}
                    </>
                  )
                )}
              </span>
              <Button variant="ghost" size="sm" onClick={(event) => openLink(issue.url, event) && opened()}>
                <ExternalLink />
                {t("views.tracker.openOnGithub")}
              </Button>
              {canEdit && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={edit.saving}
                  onClick={() => void edit.update({ state: issue.closed ? "open" : "closed" }, { closed: !issue.closed })}
                >
                  {issue.closed ? <RotateCcw /> : <CircleCheck />}
                  {t(issue.closed ? "views.tracker.reopenIssue" : "views.tracker.closeIssue")}
                </Button>
              )}
              {!issue.closed && (
                <Button size="sm" title={t("views.tracker.workHelp")} onClick={() => leave(() => props.onWork(issue.number))}>
                  <MessageSquarePlus />
                  {t("views.tracker.work")}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The title, edited by clicking it. Enter or leaving the field saves, Esc
 *  (handled by the dialog) puts the old one back. */
function EditableTitle(props: {
  title: string;
  canEdit: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  onSave: (title: string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const { title, open } = props;
  const [draft, setDraft] = useState(title);
  const busy = useRef(false);
  useEffect(() => {
    if (open) setDraft(title);
    // Only when it opens: a refresh meanwhile must not replace the draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const save = async () => {
    if (busy.current || !open) return;
    const next = draft.trim();
    if (!next || next === title) return props.onOpen(false);
    busy.current = true;
    const saved = await props.onSave(next);
    busy.current = false;
    if (saved) props.onOpen(false);
  };

  const look = "text-lg leading-snug font-semibold";
  if (open) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <input
          autoFocus
          value={draft}
          aria-label={t("views.tracker.editTitle")}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void save()}
          className={`-mx-2 w-[calc(100%+1rem)] rounded-md bg-transparent px-2 py-0.5 outline-none ring-2 ring-ring ${look}`}
        />
      </form>
    );
  }
  return (
    <DialogTitle className={look}>
      {props.canEdit ? (
        <PlainButton
          title={t("views.tracker.editTitle")}
          onClick={() => props.onOpen(true)}
          className="-mx-2 cursor-text rounded-md px-2 py-0.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          {title}
        </PlainButton>
      ) : (
        title
      )}
    </DialogTitle>
  );
}
