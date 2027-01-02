import { memo, type ReactNode } from "react";
import { kx } from "@thock/ui/kit/primitives";
import { lineKind, type AnnotatedLine } from "./diff-lines";

/** Code lines (added, removed, context) in fg-1; hunk headers fg-2; file
 *  headers (`diff --git`, `index`, `---`/`+++`) recede to fg-3. */
function diffTextColor(kind: ReturnType<typeof lineKind>, text: string): string {
  if (kind === "add" || kind === "del") return "text-fg-1";
  if (kind === "hunk") return "text-fg-2";
  return text.startsWith(" ") ? "text-fg-1" : "text-fg-3";
}

/** The text between two places, in its syntax colours. */
export function colored({ text, colors = [] }: AnnotatedLine, from: number, to: number): ReactNode[] {
  const out: ReactNode[] = [];
  let at = from;
  for (const [start, end, name] of colors) {
    const [first, last] = [Math.max(start, at), Math.min(end, to)];
    if (first >= last) continue;
    if (first > at) out.push(text.slice(at, first));
    out.push(<span key={first} className={name}>{text.slice(first, last)}</span>);
    at = last;
  }
  if (at < to) out.push(text.slice(at, to));
  return out;
}

/**
 * One diff line. Colour sits only in the background (GitHub Primer's rule):
 * the text keeps its own colours so added and removed code reads like the rest; a 2px
 * mark next to the line numbers carries the side for a quick scan.
 */
export const DiffLine = memo(function DiffLine({ line, compact = false }: {
  line: AnnotatedLine;
  /** For the narrow panel: one line number and no wrapping, so every line is
   *  as tall as the next. */
  compact?: boolean;
}) {
  const text = line.text;
  const kind = lineKind(line);
  const word = line.word;
  return (
    <div
      data-diff-kind={kind ?? "context"}
      className={kx(
        "flex font-code text-code",
        compact ? "h-full min-h-5 whitespace-pre" : "whitespace-pre-wrap break-all",
        kind === "add" && "bg-diff-add",
        kind === "del" && "bg-diff-del",
        kind === "hunk" && "bg-accent-soft",
      )}
    >
      {!compact && (
        <span className="k-tnum w-10 shrink-0 pr-2 text-right text-fg-3 select-none">
          {line.oldNo ?? ""}
        </span>
      )}
      <span className="k-tnum w-10 shrink-0 pr-2 text-right text-fg-3 select-none">
        {line.newNo ?? (compact ? line.oldNo : null) ?? ""}
      </span>
      <span
        aria-hidden
        className={kx(
          "w-0.5 shrink-0 self-stretch",
          kind === "add" && "bg-diff-add-mark",
          kind === "del" && "bg-diff-del-mark",
        )}
      />
      <span
        className={kx(
          "min-w-0 flex-1 pr-3 pl-2",
          compact && kind === "hunk" ? "text-fg-3" : diffTextColor(kind, text),
        )}
      >
        {compact && kind === "hunk" ? (
          // Where the lines are, not their numbers: those are in the gutter.
          text.replace(/^@@[^@]*@@ ?/, "⋯ ")
        ) : text.length === 0 ? (
          " "
        ) : word ? (
          <>
            {colored(line, 0, word[0])}
            <span
              data-diff-word
              className={kx("rounded-[2px]", kind === "add" ? "bg-diff-add-word" : "bg-diff-del-word")}
            >
              {colored(line, word[0], word[1])}
            </span>
            {colored(line, word[1], text.length)}
          </>
        ) : (
          colored(line, 0, text.length)
        )}
      </span>
    </div>
  );
});
