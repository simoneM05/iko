import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import ArrowUp from "@thock/ui/icons/arrow-up";
import Check from "@thock/ui/icons/check";
import Copy from "@thock/ui/icons/copy";
import MessageCircleQuestion from "@thock/ui/icons/message-circle-question-mark";
import MessageSquarePlus from "@thock/ui/icons/message-square-plus";
import RotateCcw from "@thock/ui/icons/rotate-ccw";
import X from "@thock/ui/icons/x";
import { cx } from "@thock/ui/utils/cx";
import { kBase } from "@thock/ui/kit/motion";
import { pointerDrag } from "@thock/ui/kit/pointer-drag";
import { useCopied } from "@thock/ipc/hooks/use-copied";
import { engineSupportsFork } from "../fork";
import { focusChosenChat } from "../new-chat-cue";
import { askSideQuestion, closeSideQuestions, keyOf, retrySideQuestion } from "../side-question";
import { changeSideThread, useSideQuestions, type SideQuestion, type SideThread } from "../side-question-threads";
import { composerBridgeRef } from "../split/composer-bridge";
import { startAgain } from "../start-again";
import { useChatStore } from "../store";
import type { ActiveSession } from "../store/persistence";
import { ChatMarkdown } from "./ChatMarkdown";

const ICON_BUTTON =
  "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-(--k-glass-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-50";

/** Free space around the panel, inside the messages of its chat. */
const RIM = 12;
const WIDTH = 380;
/** Of the panel, when it is dragged to the bottom. */
const MIN_HEIGHT = 180;

/** The conversation goes on in a chat of its own, with the answer in the
 *  message being written: what `/btw` said is in no transcript. */
async function goOnInNewChat(session: ActiveSession, item: SideQuestion): Promise<void> {
  if (session.sessionId && engineSupportsFork(session.engine)) {
    // Not copied: the store has said why.
    if (!(await useChatStore.getState().forkSession(session.engine, session.sessionId, session.workspacePath, null))) return;
  } else {
    startAgain(session, null, 0);
  }
  const { active, drafts, setDraft } = useChatStore.getState();
  if (!active) return;
  const key = keyOf(active);
  const quote = `> ${item.question.replace(/\n/g, "\n> ")}\n\n${item.answer}\n\n`;
  setDraft(key, drafts[key] ? `${drafts[key]}\n\n${quote}` : quote);
}

function Item({ item, session }: { item: SideQuestion; session: ActiveSession }) {
  const { t } = useTranslation();
  const { copied, copy } = useCopied();
  // A copy is made of a chat at rest.
  const busy = useChatStore((s) => {
    const key = keyOf(session);
    return engineSupportsFork(session.engine) && Boolean(s.streamingByKey[key] || s.forkingByKey[key]);
  });
  // The project has one new chat: until it has its session, this is it.
  const starting = session.sessionId === null;
  const { answer, error } = item;
  const goOn = busy ? t("chat.btw.goOnBusy") : t("chat.btw.goOn");
  return (
    <li className="flex flex-col gap-2">
      <p className="max-w-[88%] self-end rounded-2xl rounded-br-md bg-(--k-glass-hover) px-3 py-1.5 break-words whitespace-pre-wrap">{item.question}</p>
      {answer !== null ? (
        <div>
          <ChatMarkdown text={answer} workspacePath={session.workspacePath} />
          <div className="mt-0.5 -ml-1.5 flex items-center">
            <button type="button" aria-label={copied ? t("chat.copied") : t("chat.copy")} title={copied ? t("chat.copied") : t("chat.copy")} onClick={() => copy(answer)} className={ICON_BUTTON}>
              {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
            </button>
            {!starting && (
              <button type="button" disabled={busy} aria-label={goOn} title={goOn} onClick={() => void goOnInNewChat(session, item)} className={ICON_BUTTON}>
                <MessageSquarePlus className="size-3.5" aria-hidden />
              </button>
            )}
          </div>
        </div>
      ) : error ? (
        <div className="flex items-start gap-1 text-[13px] leading-5">
          <p role="alert" className="min-w-0 flex-1 py-1 break-words text-destructive">
            {t(`chat.btw.error.${error.kind}`, error.kind === "failed" ? { reason: error.reason } : undefined)}
          </p>
          <button type="button" aria-label={t("chat.btw.retry")} title={t("chat.btw.retry")} onClick={() => void retrySideQuestion(session, item.id)} className={ICON_BUTTON}>
            <RotateCcw className="size-3.5" aria-hidden />
          </button>
        </div>
      ) : (
        <p role="status" className="animate-pulse text-[13px] leading-5 text-muted-foreground motion-reduce:animate-none">{t("chat.btw.waiting")}</p>
      )}
    </li>
  );
}

/** How far from the top right corner; the style keeps it inside, whatever the
 *  size of the chat becomes. */
function placeOf({ right, top }: { right: number; top: number }) {
  return {
    width: `min(${WIDTH}px, calc(100% - ${2 * RIM}px))`,
    right: `clamp(${RIM}px, ${right}px, max(${RIM}px, calc(100% - ${WIDTH + RIM}px)))`,
    top: `clamp(${RIM}px, ${top}px, max(${RIM}px, calc(100% - ${MIN_HEIGHT + RIM}px)))`,
    maxHeight: `min(520px, calc(100% - ${RIM}px - clamp(${RIM}px, ${top}px, max(${RIM}px, calc(100% - ${MIN_HEIGHT + RIM}px)))))`,
  };
}

function Panel({ session, thread }: { session: ActiveSession; thread: SideThread }) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const key = keyOf(session);
  const { items, draft, focus, at = { right: RIM, top: RIM } } = thread;
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);

  useEffect(() => {
    if (!focus) return;
    field.current?.focus({ preventScroll: true });
    changeSideThread(key, { focus: false });
  }, [focus, key]);

  // The newest is what was just asked, or just answered: its start is shown.
  useEffect(() => {
    const last = list.current?.lastElementChild as HTMLElement | null | undefined;
    if (last && list.current) list.current.scrollTop = last.offsetTop - list.current.offsetTop - RIM;
  }, [items]);

  const close = () => {
    closeSideQuestions(key);
    focusChosenChat(composerBridgeRef);
  };
  const send = () => {
    const question = draft.trim();
    if (!question) return;
    changeSideThread(key, { draft: "" });
    void askSideQuestion(session, question);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    // Here it closes the panel; it never stops the reply.
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  const onFieldKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.altKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };
  const onGrab = (event: PointerEvent<HTMLElement>) => {
    const box = panel.current;
    const area = box?.offsetParent;
    if (!box || !area || event.button !== 0 || (event.target as Element).closest("button")) return;
    const from = box.getBoundingClientRect();
    const around = area.getBoundingClientRect();
    const start = { right: around.right - from.right, top: from.top - around.top };
    const moved = (to: { x: number; y: number }) => {
      const right = start.right - (to.x - event.clientX);
      const top = start.top + (to.y - event.clientY);
      changeSideThread(key, {
        at: {
          right: Math.max(RIM, Math.min(right, around.width - from.width - RIM)),
          top: Math.max(RIM, Math.min(top, around.height - MIN_HEIGHT - RIM)),
        },
      });
    };
    const before = thread.at;
    let dropped = false;
    stopDrag.current = pointerDrag(event, {
      cursor: "grabbing",
      onMove: moved,
      onDrop: (to) => {
        dropped = true;
        moved(to);
      },
      onEnd: () => {
        stopDrag.current = null;
        if (!dropped) changeSideThread(key, { at: before });
      },
    });
  };

  return (
    <m.section
      ref={panel}
      aria-label={t("chat.btw.label")}
      data-side-question
      data-panel-glass
      initial={false}
      exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: 4, scale: 0.985, transition: kBase }}
      style={placeOf(at)}
      className="k-glass absolute z-20 flex flex-col overflow-hidden text-ui leading-5.5 [&_.prose-chat]:text-ui! [&_.prose-chat]:leading-5.5!"
      onKeyDown={onKeyDown}
    >
      <header onPointerDown={onGrab} className="flex h-10 shrink-0 cursor-grab touch-none items-center gap-2 pr-1.5 pl-3.5 text-[13px] select-none">
        <MessageCircleQuestion className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 truncate font-medium">{t("chat.btw.label")}</span>
        <button type="button" aria-label={t("chat.btw.close")} title={t("chat.btw.close")} onClick={close} className={cx(ICON_BUTTON, "ml-auto")}>
          <X className="size-4" aria-hidden />
        </button>
      </header>
      {items.length === 0 ? (
        <p className="px-3.5 pb-3 text-[13px] leading-5 text-muted-foreground">{t("chat.btw.none")}</p>
      ) : (
        <ul ref={list} aria-live="polite" className="k-thin-scroll flex min-h-0 flex-col gap-4 overflow-y-auto px-3.5 pt-1 pb-3">
          {items.map((item) => <Item key={item.id} item={item} session={session} />)}
        </ul>
      )}
      <div className="flex shrink-0 items-end gap-1 border-t border-(--k-glass-line) py-1.5 pr-1.5 pl-3.5">
        <textarea
          ref={field}
          rows={1}
          value={draft}
          aria-label={t("chat.btw.ask")}
          placeholder={items.length === 0 ? t("chat.btw.ask") : t("chat.btw.askMore")}
          onChange={(event) => changeSideThread(key, { draft: event.target.value })}
          onKeyDown={onFieldKeyDown}
          className="k-thin-scroll field-sizing-content block max-h-28 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent py-[3px] outline-none placeholder:text-muted-foreground"
        />
        <button type="button" disabled={!draft.trim()} aria-label={t("chat.btw.send")} title={t("chat.btw.send")} onClick={send} className={ICON_BUTTON}>
          <ArrowUp className="size-4" aria-hidden />
        </button>
      </div>
    </m.section>
  );
}

/** `/btw`: a small panel over the messages of its chat, which can be moved.
 *  It knows the chat; nothing said here is in it. */
export function SideQuestionPanel({ session }: { session: ActiveSession | null }) {
  const key = session ? keyOf(session) : "";
  const thread = useSideQuestions((s) => s.byKey[key]);
  return (
    // By chat: another one never shows this fading out.
    <AnimatePresence key={key}>
      {session && thread?.open && <Panel key="panel" session={session} thread={thread} />}
    </AnimatePresence>
  );
}
