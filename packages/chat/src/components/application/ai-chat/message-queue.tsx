import { Button } from "@thock/ui/components/base/buttons/button";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { Kbd } from "@thock/ui/kit/primitives";
import { useTranslation } from "react-i18next";
import ChevronDown from "@thock/ui/icons/chevron-down";
import ChevronUp from "@thock/ui/icons/chevron-up";
import ImageIcon from "@thock/ui/icons/image";
import ListOrdered from "@thock/ui/icons/list-ordered";
import SendHorizontal from "@thock/ui/icons/send-horizontal";
import X from "@thock/ui/icons/x";
import type { QueuedMessage, QueueMoveDirection } from "../../../features/chat/store";
import Clock from "@thock/ui/icons/clock";
import Paperclip from "@thock/ui/icons/paperclip";
import { attachmentLabels, readPrompt, sentRefs, withNames } from "../../../features/chat/attachment-refs";
import { formatClock } from "../../../features/chat/usage-limit-rules";
import { cx } from "@thock/ui/utils/cx";

/**
 * Card above the composer listing messages queued while a turn streams.
 * Numbering follows the send order: #1 sits closest to the input and drains
 * first. Rows render newest-first so the next message to send is at the
 * bottom, matching the reference desktop-cc-gui queue card. Layout classes
 * (width, alignment) come from the caller via `className`.
 */

const PREVIEW_LIMIT = 120;

/** Reorder arrows share the row-action look; the end-of-list one is disabled
 *  (cursor + dim) rather than unmounted so the control keeps its place. */

function preview(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length <= PREVIEW_LIMIT
    ? normalized
    : `${normalized.slice(0, PREVIEW_LIMIT - 1)}…`;
}

export interface MessageQueueProps {
  queue: QueuedMessage[];
  onRemove: (id: string) => void;
  /** Send one row now instead of waiting the turn out; a running turn is
   *  stopped first, since an engine takes one prompt at a time. Row button
   *  only renders when provided. */
  onSendNow?: (id: string) => void;
  /** The running turn takes messages: "now" hands the row to it, without
   *  stopping it. These are the keys that do it for the next row. */
  steerKeys?: string;
  /** Move one row a single step inside the card; arrows only render when
   *  provided and more than one message is queued. Directions are
   *  screen-relative ("up" = toward the top of the card = sent later). */
  onMove?: (id: string, direction: QueueMoveDirection) => void;
  /** Clear every queued message; header button only renders when provided. */
  onClear?: () => void;
  /** The user stopped the turn: the queue waits until told to go on. */
  onResume?: () => void;
  className?: string;
}

export function MessageQueue({ queue, onRemove, onMove, onSendNow, steerKeys, onClear, onResume, className }: MessageQueueProps) {
  const { t, i18n } = useTranslation();
  if (queue.length === 0) return null;

  return (
    <div
      className={cx(
        "flex flex-col rounded-2xl border border-separator-border bg-background-secondary-default shadow-dropdown",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-2 pb-1">
        <span className="flex min-w-0 items-center gap-1.5 text-caption-1-medium text-text-secondary">
          <ListOrdered className="size-3.5 shrink-0 text-foreground-icon-tertiary" aria-hidden />
          <span className="truncate">{t("chat.queueTitle")}</span>
          <span className="shrink-0 rounded-full bg-background-tertiary-default px-1.5 py-px text-caption-2-medium text-text-tertiary">
            {queue.length}
          </span>
          {onResume && <span className="truncate" title={t("chat.queuePausedHint")}>{t("chat.queuePaused")}</span>}
        </span>
        {steerKeys && (
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-caption-1-regular text-text-tertiary" title={t("chat.queueSteerHint")}>
            <Kbd>{steerKeys}</Kbd>
            {t("chat.queueSteer")}
          </span>
        )}
        {onResume && (
          <Button onClick={onResume} variant="ghost" size="xs" className="ml-auto">
            {t("chat.queueResume")}
          </Button>
        )}
        {onClear && (
          <Button
            onClick={onClear}
            variant="ghost"
            size="xs"
            className="text-muted-foreground hover:text-text-error-primary"
          >
            {t("chat.queueClear")}
          </Button>
        )}
      </div>
      <div className="flex max-h-28 flex-col gap-0.5 overflow-y-auto px-1.5 pb-1.5">
        {[...queue].reverse().map((item, reversedIndex) => {
          const position = queue.length - reversedIndex;
          // Top row is the last queued message, bottom row the next to send.
          const canMoveUp = reversedIndex > 0;
          const canMoveDown = reversedIndex < queue.length - 1;
          const sent = readPrompt(item.text);
          const text = withNames(sent.text, sentRefs(sent, item.images, attachmentLabels(t)));
          const others = sent.texts.length + sent.files.length;
          return (
            <div
              key={item.id}
              className="group grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-2 rounded-xl px-2 py-1.5 transition-colors hover:bg-background-tertiary-hover"
            >
              {item.sendAt === undefined && !item.waits ? (
                <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-button-primary text-caption-2-medium text-text-white">
                  {position}
                </span>
              ) : (
                <Clock className="size-[18px] shrink-0 p-px text-foreground-icon-tertiary" aria-hidden />
              )}
              <span
                className="min-w-0 truncate text-body-regular text-text-primary"
                title={text}
                aria-label={text}
              >
                {item.images.length > 0 && (
                  <span
                    className="mr-1.5 inline-flex items-center gap-0.5 rounded-md bg-background-tertiary-default px-1 py-px align-middle text-caption-1-medium text-text-secondary"
                    title={t("chat.queueImages", { count: item.images.length })}
                  >
                    <ImageIcon className="size-3" aria-hidden />
                    {item.images.length}
                  </span>
                )}
                {others > 0 && (
                  <Paperclip className="mr-1.5 inline size-3.5 align-[-2px] text-foreground-icon-tertiary" aria-label={t("chat.attachmentCount", { count: others })} />
                )}
                {item.steerId && (
                  <span className="mr-1.5 text-text-secondary" title={t("chat.queueSteerHint")}>{t("chat.queueSteering")}</span>
                )}
                {item.waits && (
                  <span className="mr-1.5 text-text-secondary">
                    {t(item.waits === "slot" ? "chat.waitsTurn" : "chat.waitsSpend")}
                  </span>
                )}
                {item.sendAt !== undefined && (
                  <span className="mr-1.5 text-text-secondary" title={t("chat.sendAtHint")}>
                    {t("chat.sendsAt", { time: formatClock(item.sendAt, Date.now(), i18n.language) })}
                  </span>
                )}
                {preview(text)}
              </span>
              {/* Already handed over: it cannot be taken back or moved. */}
              {!item.steerId && <span className="flex shrink-0 items-center gap-0.5">
                {onMove && queue.length > 1 && (
                  <>
                    <ToolButton
                      size="xs"
                      aria-label={t("chat.queueMoveUp")}
                      title={t("chat.queueMoveUp")}
                      disabled={!canMoveUp}
                      onClick={() => onMove(item.id, "up")}
                    >
                      <ChevronUp className="size-3.5" aria-hidden />
                    </ToolButton>
                    <ToolButton
                      size="xs"
                      aria-label={t("chat.queueMoveDown")}
                      title={t("chat.queueMoveDown")}
                      disabled={!canMoveDown}
                      onClick={() => onMove(item.id, "down")}
                    >
                      <ChevronDown className="size-3.5" aria-hidden />
                    </ToolButton>
                  </>
                )}
                {onSendNow && (
                  <ToolButton
                    size="xs"
                    aria-label={t(steerKeys ? "chat.queueSteer" : "chat.queueSendNow")}
                    title={steerKeys ? t("chat.queueSteerHint") : undefined}
                    onClick={() => onSendNow(item.id)}
                  >
                    <SendHorizontal className="size-3.5" aria-hidden />
                  </ToolButton>
                )}
                <ToolButton
                  size="xs"
                  aria-label={t("chat.queueRemove")}
                  title={t("chat.queueRemove")}
                  onClick={() => onRemove(item.id)}
                  className="hover:text-text-error-primary"
                >
                  <X className="size-3.5" aria-hidden />
                </ToolButton>
              </span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
