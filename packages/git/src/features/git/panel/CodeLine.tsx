import { memo } from "react";
import { kx } from "@thock/ui/kit/primitives";
import { lineKind, type AnnotatedLine } from "../diff-lines";
import { colored } from "../DiffLine";

/** One line of code, as tall as every other. Its number carries the colour of
 *  what happened to it, its sign has a column of its own, and the code starts
 *  where it starts in the file. */
export const CodeLine = memo(function CodeLine({ line }: { line: AnnotatedLine }) {
  const kind = lineKind(line);
  const [add, del] = [kind === "add", kind === "del"];
  const { text, word } = line;
  return (
    <div data-diff-kind={kind ?? "context"} className={kx("flex h-full whitespace-pre text-fg-1", add && "bg-diff-add", del && "bg-diff-del")}>
      {/* It stays when a long line is moved sideways. */}
      <span className="sticky left-0 z-1 flex shrink-0 bg-panel select-none">
        <span className={kx("k-tnum flex w-[68px]", add ? "text-diff-add-mark" : del ? "text-diff-del-mark" : "text-fg-3", add && "bg-diff-add-number", del && "bg-diff-del-number")}>
          <span aria-hidden className={kx("w-[3px] shrink-0", add && "bg-diff-add-mark", del && "bg-diff-del-mark")} />
          <span className="w-10 text-right">{line.newNo ?? line.oldNo ?? ""}</span>
          <span className="flex-1 text-center">{add ? "+" : del ? "−" : ""}</span>
        </span>
      </span>
      <span className="min-w-0 flex-1 pr-4 pl-2">
        {word ? (
          <>
            {colored(line, 1, word[0])}
            <span data-diff-word className={kx("rounded-[3px] py-px", add ? "bg-diff-add-word" : "bg-diff-del-word")}>{colored(line, word[0], word[1])}</span>
            {colored(line, word[1], text.length)}
          </>
        ) : colored(line, 1, text.length)}
      </span>
    </div>
  );
});
