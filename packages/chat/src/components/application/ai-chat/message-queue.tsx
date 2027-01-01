import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { kSlow } from "@thock/ui/kit/motion";
import { pointerDrag } from "@thock/ui/kit/pointer-drag";
import { Button, Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import type { QueuedMessage } from "../../../features/chat/store";
import { attachmentLabels, composePrompt, readPrompt, sentRefs, withNames } from "../../../features/chat/attachment-refs";
import { formatClock } from "../../../features/chat/usage-limit-rules";

const PREVIEW_LIMIT = 160;

function preview(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length <= PREVIEW_LIMIT
    ? normalized
    : `${normalized.slice(0, PREVIEW_LIMIT - 1)}…`;
}

export interface MessageQueueProps {
  queue: QueuedMessage[];
  onRemove: (id: string) => void;
  /** Hold a message while it is being changed (what is written so far), or
   *  let it go as it was (null). Rows can be changed only when provided. */
  onEdit?: (id: string, draft: string | null) => void;
  /** The changed message, attachments included. */
  onRewrite?: (id: string, text: string) => void;
  /** Send one row now. While a turn runs it is stopped first, and the button
   *  says so: an engine takes one prompt at a time. */
  onSendNow?: (id: string) => void;
  /** Give one row to the agent at work, which reads it without stopping. Only
   *  when that agent can. */
  onSteer?: (id: string) => void;
  /** The keys that do it with the next row. */
  steerKeys?: string;
  /** A row the agent at work cannot read (`/compact`). */
  needsOwnTurn?: (item: QueuedMessage) => boolean;
  /** Put a row at a place of the queue, 0 being the next to leave. */
  onMove?: (id: string, index: number) => void;
  onClear?: () => void;
  /** Set while a stop keeps the queue parked. */
  onResume?: () => void;
  /** A turn is running. */
  running?: boolean;
}

/** A row on its way to another place: how far it is from its own, and where a
 *  release would put it. */
interface Held {
  id: string;
  from: number;
  to: number;
  by: number;
  height: number;
}

/** Pointer this near the top or the bottom of a long queue: it scrolls. */
const EDGE = 24;

/**
 * The messages waiting for the turn to end: a drawer on the composer's tray,
 * right above the field they were written in. In the order they leave, the
 * next one on top. A click on one changes it where it is; until it is done, it
 * and those behind it stay. A row is dragged to its new place, or moved with
 * the arrow keys on its handle.
 */
export function MessageQueue({ queue, onRemove, onEdit, onRewrite, onMove, onSendNow, onSteer, steerKeys, needsOwnTurn, onClear, onResume, running = false }: MessageQueueProps) {
  const { t } = useTranslation();
  const listId = useId();
  const still = useReducedMotion();
  const [open, setOpen] = useState(true);
  const [held, setHeld] = useState<Held | null>(null);
  const [said, setSaid] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  // A row left, or came, during a drag: the places it was measured on are gone.
  const ids = queue.map((item) => item.id).join(" ");
  useEffect(() => () => stopDrag.current?.(), [ids]);

  const canMove = onMove !== undefined && queue.length > 1;
  const canSteer = (item: QueuedMessage) => onSteer !== undefined && needsOwnTurn?.(item) !== true;
  const next = queue.findIndex((item) => item.sendAt === undefined && !item.refused);
  const nextToSteer = queue.findIndex((item) => !item.steerId && item.sendAt === undefined && canSteer(item));

  const place = (item: QueuedMessage, index: number) => {
    onMove?.(item.id, index);
    setSaid(t("shell.moved", { name: preview(readPrompt(item.text).text), place: index + 1, count: queue.length }));
  };
  const grab = (event: PointerEvent, item: QueuedMessage, from: number) => {
    // A finger scrolls the list, unless it is on the handle.
    const onHandle = (event.target as HTMLElement).closest("[data-queue-handle]") !== null;
    if (!canMove || item.steerId || event.button !== 0 || (event.pointerType === "touch" && !onHandle)) return;
    const box = list.current;
    if (!box) return;
    // By id: a row on its way out is still in the page.
    const rows = new Map([...box.children].map((row) => [(row as HTMLElement).dataset.id, row as HTMLElement]));
    const spans = queue.map(({ id }) => ({ top: rows.get(id)?.offsetTop ?? 0, height: rows.get(id)?.offsetHeight ?? 0 }));
    const own = spans[from];
    if (!own) return;
    const startScroll = box.scrollTop;
    const startY = event.clientY;
    let to = from;
    stopDrag.current?.();
    stopDrag.current = pointerDrag(event, {
      cursor: "grabbing",
      onMove: ({ y }) => {
        const edge = box.getBoundingClientRect();
        if (y < edge.top + EDGE) box.scrollTop -= 8;
        else if (y > edge.bottom - EDGE) box.scrollTop += 8;
        const last = spans.at(-1)!;
        const by = Math.max(spans[0]!.top - own.top, Math.min(last.top + last.height - own.height - own.top, y - startY + box.scrollTop - startScroll));
        // A row gives way when the edge of the one in hand passes its middle.
        const top = own.top + by;
        to = spans.filter((span, index) => index !== from && span.top + span.height / 2 < (index < from ? top : top + own.height)).length;
        setHeld({ id: item.id, from, to, by, height: own.height });
      },
      onDrop: () => {
        if (to !== from) place(item, to);
      },
      onEnd: () => {
        stopDrag.current = null;
        setHeld(null);
      },
    });
  };
  const shift = (index: number) => {
    if (!held) return 0;
    if (index === held.from) return held.by;
    if (index > held.from && index <= held.to) return -held.height;
    if (index < held.from && index >= held.to) return held.height;
    return 0;
  };

  const count = t("chat.queueTotal", { count: queue.length });
  const first = queue[next < 0 ? 0 : next];
  return (
    <AnimatePresence initial={false}>
      {queue.length > 0 && (
        <m.section
          key="queue"
          aria-label={t("chat.queueTitle")}
          data-queue-paused={onResume ? true : undefined}
          initial={still ? false : { height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={still ? undefined : { height: 0, opacity: 0 }}
          transition={kSlow}
          // Above the field's resize handle, which reaches over the last row.
          className="relative z-20 overflow-hidden"
        >
          <span aria-live="polite" className="sr-only">{said}</span>
          <div className="k-queue mb-1">
            <header className="flex h-8 items-center gap-1 pr-1 pl-1.5">
              <button
                type="button"
                aria-expanded={open}
                aria-controls={listId}
                onClick={() => setOpen(!open)}
                className="flex h-6 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left text-small text-fg-2 outline-none hover:text-fg-1 focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <Icon name="collapse" size="inline" className={kx("transition-transform duration-(--k-dur-base)", !open && "-rotate-90")} />
                <span className="k-tnum shrink-0 font-medium text-fg-1">{count}</span>
                <span className="min-w-0 truncate">
                  {onResume ? t("chat.queuePausedHint") : !open && first ? preview(readPrompt(first.text).text) : t("chat.queueHint")}
                </span>
              </button>
              {onResume && <Button onClick={onResume} variant="secondary" size="sm">{t("chat.queueResume")}</Button>}
              {onClear && queue.length > 1 && <Button onClick={onClear} variant="ghost" size="sm">{t("chat.queueClear")}</Button>}
            </header>
            {open && (
              <ol ref={list} id={listId} className="k-thin-scroll relative flex max-h-[min(38vh,252px)] flex-col overflow-y-auto px-1 pb-1">
                <AnimatePresence initial={false}>
                  {queue.map((item, index) => {
                    const by = shift(index);
                    const lifted = held?.id === item.id;
                    return (
                      <m.li
                        key={item.id}
                        data-id={item.id}
                        initial={still ? false : { height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={still ? undefined : { height: 0, opacity: 0 }}
                        transition={kSlow}
                        className={kx("shrink-0", lifted && "relative z-10")}
                      >
                        {item.editing !== undefined && onEdit && onRewrite ? (
                          <Editor item={item} onEdit={onEdit} onRewrite={onRewrite} />
                        ) : (
                          <div
                            data-queue-row
                            data-held={lifted || undefined}
                            onPointerDown={(event) => grab(event, item, index)}
                            style={by === 0 ? undefined : { transform: `translateY(${by}px)` }}
                            // The others make room; the row in hand follows it.
                            className={kx("k-queue-row", held && !lifted && "transition-transform duration-(--k-dur-base)")}
                          >
                            <Row
                              item={item}
                              next={index === next}
                              onEdit={onRewrite && onEdit}
                              handle={canMove && !item.steerId && (
                                <button
                                  type="button"
                                  data-queue-handle
                                  aria-label={t("chat.queueMove", { name: preview(readPrompt(item.text).text) })}
                                  title={t("chat.queueMoveHint")}
                                  onKeyDown={(event) => {
                                    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
                                    if (step === 0) return;
                                    event.preventDefault();
                                    if (index + step < 0 || index + step >= queue.length) return;
                                    const handle = event.currentTarget;
                                    place(item, index + step);
                                    // Moving it in the page took its focus away.
                                    window.setTimeout(() => handle.focus(), 0);
                                  }}
                                >
                                  <Icon name="grip" size="inline" />
                                </button>
                              )}
                              actions={
                                <>
                                  {running && canSteer(item) && onSteer && (
                                    <IconButton size="sm" icon="steer" label={t("chat.queueSteer")} shortcut={index === nextToSteer ? steerKeys : undefined} onClick={() => onSteer(item.id)} />
                                  )}
                                  {onSendNow && (
                                    <IconButton size="sm" icon={running ? "stopAndSend" : "send"} label={t(running ? "chat.queueStopSend" : "chat.queueSendNow")} onClick={() => onSendNow(item.id)} />
                                  )}
                                  <IconButton size="sm" icon="close" label={t("chat.queueRemove")} onClick={() => onRemove(item.id)} />
                                </>
                              }
                            />
                          </div>
                        )}
                      </m.li>
                    );
                  })}
                </AnimatePresence>
              </ol>
            )}
          </div>
        </m.section>
      )}
    </AnimatePresence>
  );
}

function Row({ item, next, handle, actions, onEdit }: {
  item: QueuedMessage;
  /** The first to leave. */
  next: boolean;
  handle: ReactNode;
  actions: ReactNode;
  onEdit?: MessageQueueProps["onEdit"];
}) {
  const { t, i18n } = useTranslation();
  const sent = readPrompt(item.text);
  const text = withNames(sent.text, sentRefs(sent, item.images, attachmentLabels(t)));
  const from = sent.from && t(`chat.arrived.named.${sent.from.chat ? "chat" : "kitsubi"}`, { name: sent.from.name });
  const others = sent.texts.filter((pasted) => !pasted.chat).length + sent.files.length;
  const why = item.steerId
    ? t("chat.queueSteering")
    : item.refused
      ? t("chat.queueRefused")
    : item.waits
      ? t(item.waits === "slot" ? "chat.waitsTurn" : "chat.waitsSpend")
      : item.sendAt !== undefined
        ? t("chat.sendsAt", { time: formatClock(item.sendAt, Date.now(), i18n.language) })
        : next
          ? t("chat.queueNext")
          : null;
  const content = (
    <>
      {item.images.length > 0 && (
        <span className="k-tnum flex shrink-0 items-center gap-1 text-small text-fg-2" title={t("chat.queueImages", { count: item.images.length })}>
          <Icon name="preview" size="inline" />
          {item.images.length}
        </span>
      )}
      {others > 0 && (
        <span role="img" className="shrink-0 text-fg-2" aria-label={t("chat.attachmentCount", { count: others })}>
          <Icon name="attach" size="inline" />
        </span>
      )}
      {from && (
        <span className="flex max-w-[40%] min-w-0 shrink-0 items-center gap-1 text-small text-fg-2">
          <Icon name="conversation" size="inline" />
          <span className="truncate">{from}</span>
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{preview(text)}</span>
      {why && (
        <span className={kx("shrink-0 text-small", item.refused ? "text-(--k-low-text)" : "text-fg-3")} title={item.steerId ? t("chat.queueSteerHint") : item.refused ? t(item.refused) : item.sendAt !== undefined && !item.waits ? t("chat.sendAtHint") : undefined}>
          {why}
        </span>
      )}
    </>
  );
  const box = kx("flex h-full min-w-0 flex-1 items-center gap-2 rounded-md px-1 text-left text-ui outline-none", next ? "text-fg-1" : "text-fg-2");
  return (
    <>
      <span className="k-queue-handle">{handle}</span>
      {/* Already handed over: it cannot be taken back, moved or changed. */}
      {/* Nor are another agent's words changed: they would pass for its own. */}
      {item.steerId || !onEdit || from ? (
        <span title={text} className={box}>{content}</span>
      ) : (
        <button
          type="button"
          title={text}
          aria-label={`${t("chat.queueEdit")}: ${text}`}
          onClick={() => onEdit(item.id, sent.text)}
          className={kx(box, "cursor-text focus-visible:ring-2 focus-visible:ring-ring/60")}
        >
          {content}
        </button>
      )}
      {!item.steerId && <span className="k-queue-actions">{actions}</span>}
    </>
  );
}

/** One message being changed in its place: Enter keeps the change, Esc drops
 *  it. What is attached stays attached. */
function Editor({ item, onEdit, onRewrite }: { item: QueuedMessage; onEdit: NonNullable<MessageQueueProps["onEdit"]>; onRewrite: NonNullable<MessageQueueProps["onRewrite"]> }) {
  const { t } = useTranslation();
  const [text, setText] = useState(item.editing ?? "");
  const field = useRef<HTMLTextAreaElement>(null);
  const sent = readPrompt(item.text);
  const refs = sentRefs(sent, item.images, attachmentLabels(t));
  // A cited chat is in the sentence already, by name.
  const beside = refs.filter((ref) => !ref.chat);

  useEffect(() => {
    const box = field.current;
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  }, []);
  useLayoutEffect(() => {
    const box = field.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [text]);

  // Another conversation takes the screen: what was written is still here
  // on the way back. Not after Save or Cancel, which end the change.
  const left = useRef<(() => void) | null>(null);
  left.current = () => onEdit(item.id, text);
  useEffect(() => () => left.current?.(), []);

  const done = (end: () => void) => {
    left.current = null;
    end();
  };
  const empty = !text.trim() && beside.length === 0;
  const cancel = () => done(() => onEdit(item.id, null));
  const save = () => done(() => {
    if (text === sent.text) onEdit(item.id, null);
    else onRewrite(item.id, composePrompt(text, refs, sent.texts));
  });
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (event.key === "Enter" && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      if (!empty) save();
    }
  };

  return (
    <div className="k-tray-field my-1 p-1.5">
      <textarea
        ref={field}
        rows={1}
        value={text}
        aria-label={t("chat.queueEdit")}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        className="k-thin-scroll block max-h-40 w-full resize-none overflow-y-auto bg-transparent px-2 py-1 text-ui leading-5.5 text-fg-1 outline-none"
      />
      <div className="flex items-center justify-end gap-1.5 pl-2">
        {beside.length > 0 && <span className="min-w-0 flex-1 truncate text-small text-fg-2">{beside.map((ref) => ref.name).join(", ")}</span>}
        <Button size="sm" variant="ghost" shortcut="Esc" onClick={cancel}>{t("common.cancel")}</Button>
        <Button size="sm" variant="primary" disabled={empty} onClick={save}>{t("common.save")}</Button>
      </div>
    </div>
  );
}
