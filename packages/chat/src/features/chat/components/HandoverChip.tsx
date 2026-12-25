import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ipc, type ContextTarget } from "@thock/ipc";
import History from "@thock/ui/icons/history";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import X from "@thock/ui/icons/x";
import { cx } from "@thock/ui/utils/cx";
import { formatTokens } from "@thock/ui/utils/format-tokens";
import { TextEditor } from "../context-map/TextEditor";
import { handoverText, roughTokens, type Handover, type HandoverPart } from "../handover";
import type { PastedText } from "../pasted-text";
import { useChatStore } from "../store";

const QUIET =
  "flex shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-(--k-glass-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60";

function Items({ part }: { part: HandoverPart }) {
  if (part.kind === "files") {
    return (
      <div className="flex min-w-0 flex-1 flex-wrap gap-1">
        {part.items.map((path) => (
          <code key={path} title={path} className="max-w-full truncate rounded-md bg-(--k-glass-selected) px-1.5 text-[12.5px] leading-[22px]">
            {path.slice(path.lastIndexOf("/") + 1)}
          </code>
        ))}
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      {part.items.map((text, i) => (
        <p key={i} title={text} className={cx("break-words", part.kind === "asked" ? "line-clamp-2" : "line-clamp-4")}>{text}</p>
      ))}
    </div>
  );
}

/** Claude writes the old chat in a page: one run at a time, stopped by
 *  `cancel` and when the chip goes away. */
function useClaudeSummary(source: ContextTarget | null, onWritten: (text: string) => void) {
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<string | null>(null);
  const written = useRef(onWritten);
  written.current = onWritten;

  const stop = useCallback(() => {
    const id = request.current;
    request.current = null;
    if (id) void ipc.contextSummaryCancel(id).catch(() => {});
  }, []);
  // Sent or taken away while it writes: the run stops too.
  useEffect(() => stop, [stop]);

  const write = async () => {
    if (!source || request.current) return;
    const id = crypto.randomUUID();
    request.current = id;
    setError(null);
    setWriting(true);
    try {
      const text = await ipc.contextSummary(source, id);
      if (request.current === id) written.current(text);
    } catch (reason) {
      if (request.current === id) setError(String(reason));
    }
    if (request.current !== id) return;
    request.current = null;
    setWriting(false);
  };
  const cancel = () => {
    stop();
    setWriting(false);
  };
  return { writing, error, write, cancel };
}

/** The offer of a summary in place of the parts, with what it costs. */
function SummaryOffer({ summary: { writing, error, write, cancel }, tokens }: {
  summary: ReturnType<typeof useClaudeSummary>;
  /** What Claude would read; 0 = not known. */
  tokens: number;
}) {
  const { t } = useTranslation();
  return (
    <div className="mt-1 flex items-center gap-3 border-t border-(--k-glass-line) px-1 pt-1 text-[13px] leading-5 text-muted-foreground">
      {writing ? (
        <>
          <span role="status" className="flex h-8 items-center gap-2 px-2">
            <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
            {t("chat.freshStart.writing")}
          </span>
          <button type="button" onClick={cancel} className={cx(QUIET, "ml-auto h-8 px-2")}>{t("common.cancel")}</button>
        </>
      ) : (
        <>
          <button type="button" onClick={() => void write()} className={cx(QUIET, "h-8 px-2 text-foreground")}>{t("chat.freshStart.ask")}</button>
          {error && <span role="alert" title={error} className="min-w-0 truncate text-destructive">{error}</span>}
          {tokens > 0 && <span className="ml-auto shrink-0 px-2 tabular-nums">{t("chat.freshStart.rereads", { tokens: formatTokens(tokens) })}</span>}
        </>
      )}
    </div>
  );
}

function Parts({ parts, onDrop }: { parts: HandoverPart[]; onDrop: (kind: HandoverPart["kind"]) => void }) {
  const { t } = useTranslation();
  return (
    <div className="k-thin-scroll flex max-h-[min(360px,45vh)] flex-col overflow-y-auto">
      {parts.map((part) => {
        const name = t(`chat.freshStart.kind.${part.kind}`);
        return (
          <div key={part.kind} className="group flex gap-4 rounded-[10px] py-2 pr-1.5 pl-3 hover:bg-(--k-glass-hover)">
            <span className="w-[104px] shrink-0 text-[13px] text-muted-foreground">{name}</span>
            <Items part={part} />
            <button
              type="button"
              aria-label={t("chat.freshStart.drop", { name })}
              onClick={() => onDrop(part.kind)}
              className={cx(QUIET, "size-6 opacity-50 group-hover:opacity-100 focus-visible:opacity-100")}
            >
              <X className="size-3" aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** Puts other parts in the handover attached to a conversation not sent yet. */
function setHandoverParts(sessionKey: string, id: string, parts: HandoverPart[]): void {
  const { composerAttachments, setComposerAttachments } = useChatStore.getState();
  const current = composerAttachments[sessionKey];
  if (!current?.texts) return;
  setComposerAttachments(sessionKey, {
    ...current,
    texts: current.texts.map((text) =>
      text.id === id && text.handover
        ? { ...text, text: handoverText(parts), handover: { ...text.handover, parts } }
        : text),
  });
}

/**
 * What the new chat takes from the one it goes on from: a chip above the text.
 * A click shows it, on glass as wide as the composer, to take away what is
 * not needed or to have Claude write a summary in its place. Only that last
 * one asks a model, and says what it reads.
 */
export function HandoverChip({ sessionKey, pasted, handover, name, onRemove }: {
  sessionKey: string;
  pasted: PastedText;
  handover: Handover;
  name: string;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const chipRef = useRef<HTMLButtonElement>(null);
  const { parts, source, sourceTokens } = handover;

  /** With nothing left there is nothing to hand over. */
  const keep = (next: HandoverPart[]) => {
    if (next.length > 0) setHandoverParts(sessionKey, pasted.id, next);
    else onRemove();
  };
  const keepSummary = (text: string) => keep(text.trim() ? [{ kind: "summary", items: [text] }] : []);
  const summary = useClaudeSummary(source, keepSummary);
  const written = parts.find((part) => part.kind === "summary");

  useEffect(() => {
    if (!open) return;
    const onPress = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPress);
    return () => document.removeEventListener("pointerdown", onPress);
  }, [open]);

  return (
    <div
      ref={rootRef}
      data-handover
      className="flex px-1"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        // Not the Esc that stops the turn.
        event.stopPropagation();
        event.preventDefault();
        setOpen(false);
        chipRef.current?.focus();
      }}
    >
      <div className={cx("flex h-8 max-w-full items-center rounded-[10px] pr-1 text-[13px] leading-5", open ? "bg-(--k-glass-selected)" : "bg-(--k-tray-hover)")}>
        <button
          ref={chipRef}
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((was) => !was)}
          className="flex h-full min-w-0 cursor-pointer items-center gap-2 rounded-[10px] pr-1.5 pl-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <History className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 truncate font-medium">{name}</span>
          <span className="shrink-0 text-muted-foreground tabular-nums">{formatTokens(roughTokens(pasted.text))}</span>
        </button>
        <button type="button" aria-label={t("chat.removeTag", { name })} onClick={onRemove} className={cx(QUIET, "size-6")}>
          <X className="size-3" aria-hidden />
        </button>
      </div>
      {open && (
        <div role="group" aria-label={name} className="k-glass absolute inset-x-0 bottom-full z-20 mb-2 p-2 text-[14px] leading-[22px]">
          {written ? (
            <TextEditor
              text={written.items[0]}
              workspacePath={source?.workspacePath ?? ""}
              label={t("chat.freshStart.summary")}
              onSave={(text) => {
                keepSummary(text);
                return null;
              }}
            />
          ) : (
            <Parts parts={parts} onDrop={(kind) => keep(parts.filter((part) => part.kind !== kind))} />
          )}
          {source && !written && <SummaryOffer summary={summary} tokens={sourceTokens} />}
        </div>
      )}
    </div>
  );
}
