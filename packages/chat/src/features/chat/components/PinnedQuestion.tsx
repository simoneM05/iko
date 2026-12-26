import { useCallback, useLayoutEffect, useMemo, useState, type RefObject } from "react";
import type { Virtualizer } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import type { Message } from "@thock/ipc";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { cx } from "@thock/ui/utils/cx";
import type { AnchorRow } from "./timeline-anchors";
import { questionText } from "./conversation-text";

/** Room of the pinned question at the top: two lines, its padding, the fade. */
export const PINNED_HEIGHT = 84;

/** Which question is above the text on screen. Null while the question itself
 *  is in view, or the next one is about to take its place. */
function usePinnedAnchor(
  scrollRef: RefObject<HTMLDivElement | null>,
  virtualizer: Virtualizer<HTMLDivElement, Element>,
  anchors: readonly AnchorRow[],
): string | null {
  const [pinned, setPinned] = useState<string | null>(null);
  const update = useCallback(() => {
    const el = scrollRef.current;
    const places = virtualizer.measurementsCache;
    if (!el || !places) return;
    const inner = el.querySelector<HTMLElement>("[data-virtual-inner]");
    const top = el.scrollTop - (inner?.offsetTop ?? 0);
    let next: string | null = null;
    for (const { id, rowIndex } of anchors) {
      const place = places[rowIndex];
      if (!place) continue;
      if (place.start > top) {
        if (place.start < top + PINNED_HEIGHT) next = null;
        break;
      }
      // A short question stays where it is and only stops moving; a long one
      // must be out of the way first, or it would show under its own summary.
      next = place.size <= PINNED_HEIGHT || place.end <= top + PINNED_HEIGHT ? id : null;
    }
    setPinned(next);
  }, [scrollRef, virtualizer, anchors]);
  // Rows measure and grow without a scroll event: every commit checks again,
  // and the state only changes when the answer does.
  useLayoutEffect(update);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let frame = 0;
    const onScroll = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [scrollRef, update]);
  return pinned;
}

/** The question stays in sight while its reply scrolls under it. A click goes
 *  back to it. */
export function PinnedQuestion({ scrollRef, virtualizer, anchors, messageAt, columnClass, onJump }: {
  scrollRef: RefObject<HTMLDivElement | null>;
  virtualizer: Virtualizer<HTMLDivElement, Element>;
  /** Questions with their place on screen. */
  anchors: readonly AnchorRow[];
  messageAt: (anchorId: string) => Message | undefined;
  columnClass: string;
  onJump: (anchorId: string, behavior?: ScrollBehavior) => void;
}) {
  const { t } = useTranslation();
  const pinned = usePinnedAnchor(scrollRef, virtualizer, anchors);
  const message = pinned ? messageAt(pinned) : undefined;
  const text = useMemo(() => message ? questionText(message).trim() : "", [message]);
  if (!pinned || !text) return null;
  return (
    // The same gutters as the messages, so the bubble does not move sideways.
    <div className="pointer-events-none absolute inset-x-0 top-0 overflow-hidden bg-linear-to-b from-background-primary-default from-80% to-transparent px-4 pt-2 pb-5 [scrollbar-gutter:stable_both-edges]">
      <div className={cx(columnClass, "flex justify-end")}>
        <PlainButton
          data-pinned-question
          title={t("chat.thread.toQuestion")}
          onClick={() => onJump(pinned, "smooth")}
          className="pointer-events-auto max-w-[80%] cursor-pointer rounded-2xl bg-bubble-user px-4 py-2 text-left text-(length:--chat-text) text-bubble-user-foreground outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          <span className="line-clamp-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</span>
        </PlainButton>
      </div>
    </div>
  );
}
