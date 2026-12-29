import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import type { QueuedMessage, QueueMoveDirection } from "../../../features/chat/store";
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
  /** Send one row now instead of waiting the turn out; a running turn is
   *  stopped first, since an engine takes one prompt at a time. Row button
   *  only renders when provided. */
  onSendNow?: (id: string) => void;
  /** The agent at work can read a message without stopping: these keys give
   *  it the next one, and `onSendNow` hands over a row. */
  steerKeys?: string;
  /** A row the agent at work cannot read (`/compact`): with `steerKeys` it has
   *  no send button, since only a stop would send it. */
  needsOwnTurn?: (item: QueuedMessage) => boolean;
  /** Move one row a single step; the buttons only render when provided and
   *  more than one message waits. */
  onMove?: (id: string, direction: QueueMoveDirection) => void;
}

/** The queue in the first line of the tray: how many wait, and what can be
 *  done with all of them. */
export function QueueSummary({ count, onClear, onResume }: { count: number; onClear?: () => void; onResume?: () => void }) {
  const { t } = useTranslation();
  if (count === 0) return null;
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1 pl-2 text-small text-fg-2">
      <span className="k-tnum px-1.5" title={onResume && t("chat.queuePausedHint")}>
        {onResume ? `${t("chat.queuePaused")}, ${t("chat.queueCount", { count })}` : t("chat.queueCount", { count })}
      </span>
      {onResume && <Button onClick={onResume} variant="secondary" size="sm">{t("chat.queueResume")}</Button>}
      {onClear && count > 1 && <IconButton size="sm" icon="remove" label={t("chat.queueClear")} onClick={onClear} />}
    </span>
  );
}

/**
 * The messages waiting for the turn to end, on the composer's own tray: in
 * the order they leave, the next one on top. A click on one changes it where
 * it is; until it is done, it and those behind it stay.
 */
export function MessageQueue({ queue, onRemove, onEdit, onRewrite, onMove, onSendNow, steerKeys, needsOwnTurn }: MessageQueueProps) {
  const { t } = useTranslation();
  if (queue.length === 0) return null;
  // What the agent at work cannot read: only its turn, or a stop, sends it.
  const staysPut = (item: QueuedMessage) => steerKeys !== undefined && needsOwnTurn?.(item) === true;
  const nextToSteer = queue.findIndex((item) => !staysPut(item));
  return (
    // Above the field's resize handle, which reaches over the last row.
    <section aria-label={t("chat.queueTitle")} className="relative z-20">
      <ol className="k-thin-scroll flex max-h-[min(38vh,264px)] flex-col overflow-y-auto">
        {queue.map((item, index) => (
          <li key={item.id}>
            {item.editing !== undefined && onEdit && onRewrite ? (
              <Editor item={item} onEdit={onEdit} onRewrite={onRewrite} />
            ) : (
              <Row
                item={item}
                position={index + 1}
                onEdit={onRewrite && onEdit}
                actions={
                  <>
                    {onEdit && onRewrite && !readPrompt(item.text).from && (
                      <IconButton size="sm" icon="edit" label={t("chat.queueEdit")} onClick={() => onEdit(item.id, readPrompt(item.text).text)} />
                    )}
                    {onMove && queue.length > 1 && (
                      <>
                        <IconButton size="sm" icon="collapse" className="[&_svg]:rotate-180" label={t("chat.queueMoveUp")} disabled={index === 0} onClick={() => onMove(item.id, "up")} />
                        <IconButton size="sm" icon="collapse" label={t("chat.queueMoveDown")} disabled={index === queue.length - 1} onClick={() => onMove(item.id, "down")} />
                      </>
                    )}
                    {onSendNow && !staysPut(item) && (
                      <IconButton size="sm" icon="send" label={t(steerKeys ? "chat.queueSteer" : "chat.queueSendNow")} shortcut={index === nextToSteer ? steerKeys : undefined} onClick={() => onSendNow(item.id)} />
                    )}
                    <IconButton size="sm" icon="close" label={t("chat.queueRemove")} onClick={() => onRemove(item.id)} />
                  </>
                }
              />
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Row({ item, position, actions, onEdit }: {
  item: QueuedMessage;
  position: number;
  actions: ReactNode;
  onEdit?: MessageQueueProps["onEdit"];
}) {
  const { t, i18n } = useTranslation();
  const sent = readPrompt(item.text);
  const text = withNames(sent.text, sentRefs(sent, item.images, attachmentLabels(t)));
  const from = sent.from && t("chat.arrived.named.chat", { name: sent.from.name });
  const others = sent.texts.filter((pasted) => !pasted.chat).length + sent.files.length;
  const why = item.steerId
    ? t("chat.queueSteering")
    : item.refused
      ? t("chat.queueRefused")
    : item.waits
      ? t(item.waits === "slot" ? "chat.waitsTurn" : "chat.waitsSpend")
      : item.sendAt !== undefined
        ? t("chat.sendsAt", { time: formatClock(item.sendAt, Date.now(), i18n.language) })
        : null;
  const content = (
    <>
      <span aria-hidden className="k-tnum w-4 shrink-0 text-small text-fg-3">{position}</span>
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
        <span className="shrink-0 text-small text-fg-3" title={item.steerId ? t("chat.queueSteerHint") : item.refused ? t(item.refused) : item.sendAt !== undefined && !item.waits ? t("chat.sendAtHint") : undefined}>
          {why}
        </span>
      )}
    </>
  );
  const box = "flex h-full min-w-0 flex-1 items-center gap-2 rounded-lg pr-2 pl-3.5 text-left text-ui text-fg-1 outline-none group-focus-within/row:pr-0 group-hover/row:pr-0";
  return (
    <div className="group/row flex h-8 items-center rounded-lg pr-1 transition-colors duration-(--k-dur-instant) hover:bg-(--k-tray-hover)">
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
      {!item.steerId && (
        // Kept in the page while unseen, so the keyboard reaches them; a
        // touch screen has no pointer to bring them out.
        <span className="flex w-0 shrink-0 items-center overflow-hidden opacity-0 group-hover/row:w-auto group-hover/row:pl-2 group-hover/row:opacity-100 group-focus-within/row:w-auto group-focus-within/row:overflow-visible group-focus-within/row:pl-2 group-focus-within/row:opacity-100 [@media(hover:none)]:w-auto [@media(hover:none)]:pl-2 [@media(hover:none)]:opacity-100">
          {actions}
        </span>
      )}
    </div>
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
