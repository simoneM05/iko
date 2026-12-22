import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import List from "lucide-react/dist/esm/icons/list";
import { cx } from "@thock/ui/utils/cx";
import { conversationTurnSummary, MIN_CONVERSATION_TURNS } from "./conversation-toc";
import type { AnchorRow } from "./timeline-anchors";
import { useTimelineVisible } from "./timeline-visibility";
import { prefersReducedMotion } from "./use-scroll-follow";

type ConversationTocProps = {
  turns: readonly Pick<AnchorRow, "id" | "text">[];
  activeTurnId: string | null;
  onJumpToTurn: (id: string, behavior: ScrollBehavior) => void;
};

export const ConversationToc = memo(function ConversationToc(props: ConversationTocProps) {
  const visible = useTimelineVisible();
  const anchorRef = useRef<HTMLSpanElement>(null);
  // The pane's header (its tab row) has a place for the conversation's tools:
  // the index goes there, so the conversation has nothing floating over it.
  const [rowSlot, setRowSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const pane = anchorRef.current?.closest("[data-split-pane]");
    setRowSlot(pane?.querySelector<HTMLElement>("[data-pane-tools]") ?? null);
  }, []);
  if (props.turns.length < MIN_CONVERSATION_TURNS) return <span ref={anchorRef} hidden />;

  if (rowSlot) {
    return (
      <>
        <span ref={anchorRef} hidden />
        {visible && createPortal(<TurnDirectory {...props} inRow />, rowSlot)}
      </>
    );
  }
  // No tab row (a lone conversation): over the messages, top right.
  return (
    <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-[min(22rem,100%)] pt-2 pr-4 pl-4 text-caption-1-medium tabular-nums">
      <span ref={anchorRef} hidden />
      {visible && <TurnDirectory {...props} />}
    </div>
  );
});

function TurnDirectory({ turns, activeTurnId, onJumpToTurn, inRow = false }: ConversationTocProps & { inRow?: boolean }) {
  const { t } = useTranslation();
  const panelId = useId();
  const progressId = `${panelId}-progress`;
  const navRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  // Mount the list on its first open and keep it mounted for the exit transition.
  const [mode, setMode] = useState<"preview" | "activated" | "closed" | null>(null);
  const hasOpened = mode !== null;
  const expanded = mode === "preview" || mode === "activated";
  const preview = () => setMode(current => current === "activated" ? current : "preview");
  const summaries = useMemo(
    () => hasOpened ? turns.map((turn) => conversationTurnSummary(turn.text)) : [],
    [hasOpened, turns],
  );

  const close = useCallback(() => {
    const focused = document.activeElement;
    if (focused !== triggerRef.current && navRef.current?.contains(focused)) {
      triggerRef.current?.focus({ preventScroll: true });
    }
    setMode("closed");
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      close();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!navRef.current?.contains(event.target as Node)) close();
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [close, expanded]);

  const label = t("chat.conversationToc");
  const activeIndex = turns.findIndex(({ id }) => id === activeTurnId);
  const question = useMemo(() => {
    const turn = turns[activeIndex];
    return turn && (conversationTurnSummary(turn.text) || t("chat.conversationTocNoText"));
  }, [turns, activeIndex, t]);
  const progress = activeIndex < 0 ? String(turns.length) : `${activeIndex + 1}/${turns.length}`;

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!expanded || !list) return;
    const current = list.querySelector('[aria-current="location"]');
    if (!current) return;
    // Move only the directory's scrollbar; the chat and outer pane stay put.
    const item = current.getBoundingClientRect();
    const view = list.getBoundingClientRect();
    if (item.top < view.top) list.scrollTop += item.top - view.top;
    else if (item.bottom > view.bottom) list.scrollTop += item.bottom - view.bottom;
  }, [expanded, activeIndex]);

  return (
    <nav
      ref={navRef}
      aria-label={label}
      className={inRow ? "relative text-caption-1-medium tabular-nums" : undefined}
      onPointerLeave={(event) => {
        if (expanded && event.pointerType === "mouse") close();
      }}
      onBlur={(event) => {
        if (expanded && !event.currentTarget.contains(event.relatedTarget)) setMode("closed");
      }}
    >
      <PlainButton
        ref={triggerRef}
        aria-label={label}
        aria-describedby={progressId}
        title={question || label}
        aria-expanded={expanded}
        aria-controls={panelId}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") preview();
        }}
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible")) preview();
        }}
        onClick={() => mode === "activated" ? close() : setMode("activated")}
        // Only an icon, quiet until pointed at: the question and the position
        // are in its tooltip and in the list it opens, not on the conversation.
        className="pointer-events-auto ml-auto flex size-7 cursor-pointer items-center justify-center rounded-md text-text-primary transition-colors hover:bg-background-secondary-hover focus-visible:outline-2 focus-visible:outline-border-focus-ring"
      >
        <List className="size-4 shrink-0" aria-hidden />
        <span id={progressId} className="sr-only">{progress}</span>
      </PlainButton>
      <div
        id={panelId}
        aria-hidden={!expanded}
        {...(!expanded ? { inert: "" } : {})}
        className={cx(
          // Start under the icon: in the header it hangs from it; over the
          // messages it stops above ScrollControl.
          inRow
            ? "absolute top-full right-0 z-30 flex w-80 max-w-[calc(100vw-2rem)] flex-col"
            : "absolute top-9 right-4 bottom-14 flex w-80 max-w-[min(calc(100%-1.5rem),calc(100vw-2rem))] flex-col",
          "transition-[opacity,translate,visibility] duration-150 ease-out motion-reduce:transition-none",
          !expanded && "invisible -translate-y-1 opacity-0",
        )}
      >
        {hasOpened && (
          // The padding keeps the pointer inside the nav on the way to the card.
          <div className={cx("flex min-h-0 flex-col pt-1.5", expanded && "pointer-events-auto")}>
            <div className="flex min-h-0 max-h-[min(60vh,360px)] flex-col overflow-hidden rounded-xl border border-separator-border bg-background-primary-default/95 shadow-dropdown backdrop-blur-sm">
              <header className="flex shrink-0 items-center justify-between gap-2 border-b border-separator-border px-3 py-2 text-caption-1-medium text-text-secondary">
                <span className="truncate">{label}</span>
                <span className="shrink-0 tabular-nums">{progress}</span>
              </header>
              <ol ref={listRef} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain p-1.5">
                {turns.map(({ id }, index) => {
                  const summary = summaries[index] || t("chat.conversationTocNoText");
                  return (
                    <li key={id} className="shrink-0">
                      <PlainButton
                        aria-current={id === activeTurnId ? "location" : undefined}
                        title={summary}
                        onClick={() => {
                          close();
                          onJumpToTurn(id, prefersReducedMotion() ? "instant" : "smooth");
                        }}
                        className={cx(
                          "flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left",
                          "hover:bg-background-secondary-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-focus-ring",
                          id === activeTurnId
                            ? "bg-background-tertiary-default text-caption-1-medium text-text-primary"
                            : "text-caption-1-regular text-text-secondary",
                        )}
                      >
                        <span className="min-w-7 shrink-0 tabular-nums text-text-tertiary">#{index + 1}</span>
                        <span className="truncate">{summary}</span>
                      </PlainButton>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        )}
      </div>
    </nav>
  );
}
