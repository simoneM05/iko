import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import Check from "@thock/ui/icons/check";
import ExternalLink from "@thock/ui/icons/external-link";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import MessageSquarePlus from "@thock/ui/icons/message-square-plus";
import { ipc, type GithubIssue, type GithubIssueDetail } from "@thock/ipc/ipc";
import { TwoPartDialog } from "@thock/ui/kit/panel-page";
import { openLink } from "@thock/workbench/features/site/open-link";
import { Button } from "@thock/ui/shadcn/button";
import { Skeleton } from "@thock/ui/shadcn/skeleton";
import { errorKey } from "./errors";
import { IssueMarkdown } from "./IssueMarkdown";
import { IssueProperties } from "./IssueProperties";
import { kindOf, statusOf } from "./kind";
import { openBlockers, type IssueIndex } from "./map";
import { toggleTask } from "./markdown-edit";
import { KindGlyph, People, StatusIcon } from "./parts";
import { UnsavedPrompt } from "./UnsavedPrompt";
import { useIssueEdit } from "./use-issue-edit";

// The editor library is large and only needed to write.
const MarkdownEditor = lazy(() => import("./MarkdownEditor"));

const when = (iso: string, lang: string) => (iso ? new Date(iso).toLocaleDateString(lang, { day: "numeric", month: "short", year: "numeric" }) : "");

/**
 * One issue without leaving Kitsubi. Left: title, description and comments, each
 * edited where it is read, by clicking it; right: the button that starts a
 * chat about it and its properties, changed the same way. Without the gh login
 * all of it is only read. Text not saved yet is never dropped without asking.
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
  const { path, issue, index, canEdit } = props;
  const [detail, setDetail] = useState<GithubIssueDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [titleOpen, setTitleOpen] = useState(false);
  const [body, setBody] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  /** What to do once the user agrees to lose unsaved text. */
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const edit = useIssueEdit({ path, issue, onChanged: props.onChanged, onError: setError });
  const sheet = useRef<HTMLDivElement>(null);

  // Focus the sheet, not the title: it is a button and would look chosen.
  useEffect(() => sheet.current?.focus(), []);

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
  const blocker = issue.closed ? undefined : index.byNumber.get(openBlockers(issue, index)[0]);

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
  /** A click on the text, not on what is in it nor at the end of a selection. */
  const editBody = (e: MouseEvent) => {
    if (!canEdit || !detail || (e.target as Element).closest("a, button, input, summary")) return;
    if (window.getSelection()?.isCollapsed === false) return;
    setBody(detail.body);
  };

  const left = (
    <div ref={sheet} tabIndex={-1} className="flex flex-auto flex-col outline-none">
      <p className="flex flex-wrap items-center gap-x-2 text-[13px] text-panel-dim">
        <KindGlyph kind={kindOf(issue)} />
        <span className="tabular-nums">#{issue.number}</span>
        <span>
          {detail
            ? t("views.tracker.openedBy", { author: detail.author, date: when(detail.createdAt, i18n.language) })
            : t("views.tracker.updated", { date: when(issue.updatedAt, i18n.language) })}
        </span>
      </p>
      <EditableTitle title={issue.title} canEdit={canEdit} open={titleOpen} onOpen={setTitleOpen} onSave={(title) => edit.update({ title }, { title })} />

      {error && (
        <p role="alert" className="mt-4 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {t(error)}
        </p>
      )}

      <section aria-label={t("views.tracker.description")} className="mt-4">
        {body !== null ? (
          <div className="flex flex-col gap-2">
            <Suspense fallback={<Skeleton className="h-40" />}>
              <MarkdownEditor
                autoFocus
                value={body}
                label={t("views.tracker.description")}
                onChange={setBody}
                onSubmit={() => void saveBody()}
                className="min-h-40"
              />
            </Suspense>
            <div className="flex items-center justify-end gap-2">
              <span className="mr-auto text-xs text-panel-dim">{t("views.tracker.saveHint")}</span>
              <Button variant="ghost" size="sm" onClick={() => setBody(null)}>
                {t("common.cancel")}
              </Button>
              <Button size="sm" disabled={edit.saving} onClick={() => void saveBody()}>
                {t("views.tracker.save")}
              </Button>
            </div>
          </div>
        ) : !detail ? (
          !error && (
            <div className="grid gap-2" aria-busy>
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          )
        ) : (
          <>
            <div onClick={editBody} className={canEdit ? "cursor-text" : undefined}>
              {detail.body.trim() ? (
                <IssueMarkdown text={detail.body} onOpened={opened} onTask={canEdit && !edit.saving ? (offset) => void tick(offset) : undefined} />
              ) : (
                <p className="text-sm text-panel-dim">{t("views.tracker.noDescription")}</p>
              )}
            </div>
            {canEdit && (
              // The keyboard's way in: the pointer clicks the text.
              <Button variant="outline" size="sm" className="mt-2 not-focus:sr-only" onClick={() => setBody(detail.body)}>
                {t("views.tracker.editBody")}
              </Button>
            )}
          </>
        )}
      </section>

      {detail && (
        <section className="mt-7 flex flex-col gap-4 border-t pt-5">
          <h3 className="text-[13px] font-medium text-panel-dim">
            {t("views.tracker.commentsTitle", { count: Math.max(issue.comments, detail.comments.length) })}
          </h3>
          {issue.comments > detail.comments.length && (
            <p className="text-sm text-panel-dim">{t("views.tracker.latestComments", { count: detail.comments.length })}</p>
          )}
          {detail.comments.map((c, i) => (
            <article key={i} className="flex flex-col gap-0.5">
              <header className="flex items-center gap-2 text-sm">
                {c.author ? <People logins={[c.author]} className="font-medium" /> : <span className="font-medium">{t("views.tracker.you")}</span>}
                <time className="text-panel-dim" dateTime={c.createdAt}>
                  {when(c.createdAt, i18n.language)}
                </time>
              </header>
              <IssueMarkdown text={c.body} onOpened={opened} />
            </article>
          ))}
          {canEdit && (
            <div className="flex flex-col gap-2">
              <Suspense fallback={<Skeleton className="h-11" />}>
                <MarkdownEditor
                  quiet
                  value={comment}
                  placeholder={t("views.tracker.commentPlaceholder")}
                  label={t("views.tracker.commentPlaceholder")}
                  onChange={setComment}
                  onSubmit={() => void sendComment()}
                />
              </Suspense>
              {comment.trim() !== "" && (
                <Button size="sm" className="self-end" disabled={edit.saving} onClick={() => void sendComment()}>
                  {t("views.tracker.comment")}
                </Button>
              )}
            </div>
          )}
        </section>
      )}

      {leaving && (
        <div className="sticky bottom-0 z-2 mt-4 flex flex-wrap items-center gap-2 rounded-xl border bg-popover px-3 py-2 shadow-md">
          <UnsavedPrompt onDiscard={leaving} onKeep={() => setLeaving(null)} />
        </div>
      )}
    </div>
  );

  const right = (
    <>
      {blocker && (
        <PlainButton
          onClick={() => leave(() => props.onOpen(blocker.number))}
          className="mb-1 flex w-full cursor-pointer flex-col gap-1 rounded-xl bg-panel-card px-3 py-2.5 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="text-[13px] text-panel-dim">{t("views.tracker.finishFirst")}</span>
          <span className="flex min-w-0 items-start gap-2 text-sm text-fg-1">
            <StatusIcon status={statusOf(blocker, index)} className="mt-[3px] size-[13px]" />
            <span className="line-clamp-2 min-w-0">{blocker.title}</span>
          </span>
        </PlainButton>
      )}
      {!issue.closed && (
        <Button className="mb-3 h-[42px] w-full rounded-xl" title={t("views.tracker.workHelp")} onClick={() => leave(() => props.onWork(issue.number))}>
          <MessageSquarePlus />
          {t("views.tracker.work")}
        </Button>
      )}
      <IssueProperties
        path={path}
        issue={issue}
        index={index}
        canEdit={canEdit}
        edit={edit}
        onOpen={(n) => leave(() => props.onOpen(n))}
        onError={setError}
      />
      {!canEdit && <p className="mt-4 text-xs leading-5 text-panel-dim">{t("views.tracker.readOnlyHint")}</p>}
      <span aria-live="polite" className="mt-auto flex min-h-6 items-center gap-1.5 pt-3 text-[13px] text-panel-dim">
        {edit.saving ? (
          <>
            <LoaderCircle aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
            {t("views.tracker.saving")}
          </>
        ) : (
          edit.saved && (
            <>
              <Check aria-hidden className="size-3.5" />
              {t("views.tracker.saved")}
            </>
          )
        )}
      </span>
    </>
  );

  return (
    <TwoPartDialog
      open
      size="issue"
      label={`#${issue.number} ${issue.title}`}
      onOpenChange={(open) => !open && leave(props.onClose)}
      onEscapeKeyDown={(e) => {
        // Esc leaves the innermost edit first; a changed description stays.
        if (titleOpen) setTitleOpen(false);
        else if (leaving) setLeaving(null);
        else if (body !== null && !bodyChanged) setBody(null);
        else return;
        e.preventDefault();
      }}
      corner={
        <Button
          variant="ghost"
          size="icon-xs"
          title={t("views.tracker.openOnGithub")}
          aria-label={t("views.tracker.openOnGithub")}
          onClick={(event) => openLink(issue.url, event) && opened()}
        >
          <ExternalLink className="size-4" />
        </Button>
      }
      left={left}
      right={right}
    />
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
  const button = useRef<HTMLHeadingElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) setDraft(title);
    // Only when it opens: a refresh meanwhile must not replace the draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Closed from the keyboard, the focus went with the field: back to the title.
  useLayoutEffect(() => {
    if (wasOpen.current && !open && document.activeElement === document.body) button.current?.querySelector("button")?.focus();
    wasOpen.current = open;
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

  const look = "text-[27px] leading-[1.25] font-semibold tracking-[-0.02em]";
  if (open) {
    return (
      <form
        className="mt-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input
          autoFocus
          value={draft}
          aria-label={t("views.tracker.editTitle")}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void save()}
          className={`-mx-2 w-[calc(100%+1rem)] rounded-md bg-transparent px-2 py-0.5 text-fg-1 ring-2 ring-ring outline-none ${look}`}
        />
      </form>
    );
  }
  return (
    <h2 ref={button} className={`mt-1.5 text-fg-1 [overflow-wrap:anywhere] ${look}`}>
      {props.canEdit ? (
        <PlainButton
          title={t("views.tracker.editTitle")}
          onClick={() => props.onOpen(true)}
          className="-mx-2 cursor-text rounded-md px-2 py-0.5 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
        >
          {title}
        </PlainButton>
      ) : (
        title
      )}
    </h2>
  );
}
