import { memo, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { copyText } from "@thock/ipc/clipboard";
import { isWeb, openExternal } from "@thock/ipc/platform";
import { useSites } from "@thock/workbench/features/site/store";
import { Button, IconButton, kx } from "@thock/ui/kit/primitives";
import { passToAgent } from "@thock/workbench/handoff";
import { spanStyle } from "./colors";
import { commandItem } from "./pass";
import type { BlockStatus, CommandBlock } from "./session";
import type { OutputLine } from "./screen";

/** More lines than this fold: to their count, or to their end when that is
 *  what one looks for (a failure, something still running). */
export const FOLD_LINES = 30;

const DOT: Record<BlockStatus, string> = {
  running: "bg-diff-add-mark k-pulse",
  ok: "bg-diff-add-mark",
  failed: "bg-error",
  stopped: "bg-muted-foreground",
};

function shownLines({ lines, open, status }: CommandBlock): readonly OutputLine[] {
  if (open === true || (open === undefined && lines.length <= FOLD_LINES)) return lines;
  return open === false || status === "ok" ? [] : lines.slice(-FOLD_LINES);
}

/** One command: how it went, what it was, how long it took, what it printed. */
export const CommandBlockRow = memo(function CommandBlockRow({ block, canRun, onRun, onStop, onToggle }: {
  block: CommandBlock;
  /** The shell is free to run a command again. */
  canRun: boolean;
  onRun: (command: string) => void;
  onStop: () => void;
  onToggle: (id: number, open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { id, command, status, lines } = block;
  const running = status === "running";
  const failed = status === "failed";
  const shown = shownLines(block);
  const long = lines.length > FOLD_LINES;
  const output = () => lines.map((line) => line.text).join("\n");
  return (
    <article
      data-status={status}
      aria-label={command}
      className={kx("group/block rounded-[13px] px-3 py-1.5", failed ? "bg-error/8" : "hover:bg-(--k-glass-hover)")}
    >
      <header className="flex min-h-[26px] items-start gap-2.5">
        <span
          role="img"
          aria-label={failed && block.exit !== null ? t("termPanel.failed", { code: block.exit }) : t(`termPanel.status.${status}`)}
          className={kx("mt-[9px] size-2 shrink-0 rounded-full", DOT[status])}
        />
        <span className="min-w-0 flex-1 py-0.5 font-code text-[13px] leading-[21px] font-medium break-words whitespace-pre-wrap text-foreground select-text">
          {command}
        </span>
        <span className="flex h-[26px] shrink-0 items-center gap-0.5">
          <Duration block={block} />
          {/* Kept in the page while unseen, so the keyboard reaches them. */}
          <span className="flex w-0 items-center gap-0.5 overflow-hidden opacity-0 group-hover/block:w-auto group-hover/block:opacity-100 focus-within:w-auto focus-within:overflow-visible focus-within:opacity-100">
            {!failed && <IconButton icon="mention" size="sm" label={t("handoff.pass")} onClick={(e) => passToAgent(commandItem(block), e.currentTarget)} />}
            <IconButton icon="copy" size="sm" label={t("termPanel.copyOutput")} disabled={lines.length === 0} onClick={() => void copyText(output())} />
            {running && <IconButton icon="stop" size="sm" label={t("termPanel.stop")} onClick={onStop} />}
            {!running && canRun && <IconButton icon="retry" size="sm" label={t("termPanel.runAgain")} onClick={() => onRun(command)} />}
          </span>
          {failed && (
            <Button size="sm" icon="mention" onClick={(e) => passToAgent(commandItem(block), e.currentTarget)}>
              {t("handoff.pass")}
            </Button>
          )}
        </span>
      </header>
      {(long || shown.length > 0 || block.url || block.truncated) && (
        <div className="pb-1 pl-[18px]">
          {long && (
            <button
              type="button"
              aria-expanded={shown.length === lines.length}
              onClick={() => onToggle(id, shown.length < lines.length)}
              className="-ml-1.5 h-6 cursor-pointer rounded-md px-1.5 text-[12.5px] text-muted-foreground tabular-nums outline-none hover:bg-(--k-glass-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              {t("termPanel.lines", { count: lines.length })}
            </button>
          )}
          {block.truncated && shown.length === lines.length && (
            <p className="text-[12.5px] text-muted-foreground">{t("termPanel.truncated")}</p>
          )}
          {shown.length > 0 && (
            <div data-output className="font-code text-[13px] leading-[21px] [overflow-wrap:anywhere] whitespace-pre-wrap text-foreground/85 select-text">
              {shown.map((line) => <Line key={line.id} line={line} />)}
            </div>
          )}
          {running && block.url && (
            <Button size="sm" icon="toolWeb" className="mt-1.5" title={block.url} onClick={() => {
              if (isWeb || !useSites.getState().open(block.url!)) openExternal(block.url!);
            }}>
              {block.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}
            </Button>
          )}
        </div>
      )}
    </article>
  );
});

const Line = memo(function Line({ line }: { line: OutputLine }) {
  return (
    <div className="min-h-[21px]">
      {line.spans.map((span, i) => <span key={i} style={spanStyle(span)}>{span.text}</span>)}
    </div>
  );
});

function Duration({ block: { startedAt, endedAt } }: { block: CommandBlock }) {
  const { i18n } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (endedAt !== null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [endedAt]);
  const text = durationText((endedAt ?? now) - startedAt, i18n.language, endedAt !== null);
  return <time className="px-1.5 text-[12.5px] whitespace-nowrap text-muted-foreground tabular-nums">{text}</time>;
}

/** "3.1s", "42s", "24m", "1h 5m"; tenths only for what has ended. */
export function durationText(ms: number, language: string, tenths = true): string {
  const unit = (value: number, name: "second" | "minute" | "hour", digits = 0) =>
    new Intl.NumberFormat(language, { style: "unit", unit: name, unitDisplay: "narrow", maximumFractionDigits: digits }).format(value);
  const seconds = Math.max(0, ms) / 1000;
  if (seconds < 10) return unit(tenths ? seconds : Math.floor(seconds), "second", tenths ? 1 : 0);
  if (seconds < 60) return unit(Math.floor(seconds), "second");
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return unit(minutes, "minute");
  const rest = minutes % 60;
  return rest === 0 ? unit(minutes / 60, "hour") : `${unit(Math.floor(minutes / 60), "hour")} ${unit(rest, "minute")}`;
}
