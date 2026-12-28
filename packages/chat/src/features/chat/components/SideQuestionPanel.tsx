import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import Check from "@thock/ui/icons/check";
import Copy from "@thock/ui/icons/copy";
import GitFork from "@thock/ui/icons/git-fork";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import X from "@thock/ui/icons/x";
import { cx } from "@thock/ui/utils/cx";
import { useCopied } from "@thock/ipc/hooks/use-copied";
import { closeSideQuestions, useSideQuestions, type SideQuestion } from "../side-question";
import { useChatStore } from "../store";
import { sessionKey, type ActiveSession } from "../store/persistence";
import { ChatMarkdown } from "./ChatMarkdown";

const QUIET =
  "flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[13px] text-muted-foreground outline-none hover:bg-(--k-glass-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-50";

const NONE: SideQuestion[] = [];

/** The conversation goes on in a copy of its own, with the answer in the
 *  message being written: what `/btw` said is in no transcript. */
async function goOnInNewChat(session: ActiveSession, item: SideQuestion): Promise<void> {
  const store = useChatStore.getState();
  if (!session.sessionId) return;
  await store.forkSession(session.engine, session.sessionId, session.workspacePath, null);
  const { active, drafts, setDraft } = useChatStore.getState();
  // Not forked: the store has said why.
  if (!active?.sessionId || active.sessionId === session.sessionId) return;
  const key = sessionKey(active.engine, active.sessionId, active.workspacePath);
  if (!drafts[key]) setDraft(key, `> ${item.question.replace(/\n/g, "\n> ")}\n\n${item.answer}\n\n`);
}

function Item({ item, session }: { item: SideQuestion; session: ActiveSession }) {
  const { t } = useTranslation();
  const { copied, copy } = useCopied();
  const busy = useChatStore((s) => {
    const key = sessionKey(session.engine, session.sessionId, session.workspacePath);
    return Boolean(s.streamingByKey[key] || s.forkingByKey[key]);
  });
  const { answer, error } = item;
  return (
    <li className="flex flex-col gap-1.5 px-3 py-2">
      <p className="font-medium break-words whitespace-pre-wrap">{item.question}</p>
      {answer !== null ? (
        <>
          <ChatMarkdown text={answer} workspacePath={session.workspacePath} />
          <div className="-ml-2 flex items-center gap-1">
            <button type="button" onClick={() => copy(answer)} className={QUIET}>
              {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
              {copied ? t("chat.copied") : t("chat.copy")}
            </button>
            <button
              type="button"
              disabled={busy}
              title={busy ? t("chat.btw.goOnBusy") : t("chat.btw.goOnHint")}
              onClick={() => void goOnInNewChat(session, item)}
              className={QUIET}
            >
              <GitFork className="size-3.5" aria-hidden />
              {t("chat.btw.goOn")}
            </button>
          </div>
        </>
      ) : error ? (
        <p role="alert" className="text-[13px] leading-5 text-destructive">
          {t(`chat.btw.error.${error.kind}`, error.kind === "failed" ? { reason: error.reason } : undefined)}
        </p>
      ) : (
        <p role="status" className="flex items-center gap-2 text-[13px] leading-5 text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
          {t("chat.btw.waiting")}
        </p>
      )}
    </li>
  );
}

/** `/btw` questions and their answers, over the composer and apart from the
 *  messages: nothing here is in the conversation. Esc closes it (the footer
 *  takes the key before the composer reads it as Stop). */
export function SideQuestionPanel({ session }: { session: ActiveSession | null }) {
  const { t } = useTranslation();
  const key = session ? sessionKey(session.engine, session.sessionId, session.workspacePath) : "";
  const open = useSideQuestions((s) => s.byKey[key]?.open ?? false);
  const items = useSideQuestions((s) => s.byKey[key]?.items ?? NONE);
  const list = useRef<HTMLUListElement>(null);
  // The newest is what was just asked, or just answered: its start is shown.
  useEffect(() => {
    const last = list.current?.lastElementChild as HTMLElement | null | undefined;
    if (open && last && list.current) list.current.scrollTop = last.offsetTop - list.current.offsetTop;
  }, [open, items]);
  if (!session || !open) return null;
  return (
    <section aria-label={t("chat.btw.label")} data-side-question className="k-tray mb-2 text-[14px] leading-[22px]">
      <header className="flex h-8 items-center gap-2 pr-1 pl-3 text-[13px] text-muted-foreground">
        <span className="min-w-0 truncate">{t("chat.btw.label")}</span>
        <button type="button" aria-label={t("chat.btw.close")} title={t("chat.btw.close")} onClick={() => closeSideQuestions(key)} className={cx(QUIET, "ml-auto w-7 justify-center px-0")}>
          <X className="size-3.5" aria-hidden />
        </button>
      </header>
      {items.length === 0 ? (
        <p className="px-3 pb-2 text-[13px] text-muted-foreground">{t("chat.btw.none")}</p>
      ) : (
        <ul ref={list} className="k-tray-field k-thin-scroll max-h-[min(360px,40vh)] divide-y divide-(--k-glass-line) overflow-y-auto">
          {items.map((item) => <Item key={item.id} item={item} session={session} />)}
        </ul>
      )}
    </section>
  );
}
