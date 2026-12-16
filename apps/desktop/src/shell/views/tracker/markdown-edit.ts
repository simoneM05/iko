/** Markdown edits on plain text: the editor's toolbar and the tick boxes. Pure
 *  functions, no React. */

export const FORMATS = ["bold", "italic", "code", "heading", "list", "tasks", "link"] as const;
export type Format = (typeof FORMATS)[number];

/** Replace `from`–`to` with `text`, then select `start`–`end`. */
export interface TextChange {
  from: number;
  to: number;
  text: string;
  start: number;
  end: number;
}

const WRAP = { bold: "**", italic: "_", code: "`" } as const;
const PREFIX = { heading: "## ", list: "- ", tasks: "- [ ] " } as const;
const LIST_MARK = /^(\s*)(?:[-*+] (?:\[[ xX]\] )?)?/;

/** What a toolbar button does to the selection; pressed twice, it undoes. */
export function formatted(value: string, start: number, end: number, format: Format): TextChange {
  const picked = value.slice(start, end);
  if (format === "link") {
    // The address is what is left to write.
    const at = start + picked.length + 3;
    return { from: start, to: end, text: `[${picked}](https://)`, start: at, end: at + "https://".length };
  }
  if (format in WRAP) {
    const mark = WRAP[format as keyof typeof WRAP];
    const size = mark.length;
    if (value.slice(start - size, start) === mark && value.slice(end, end + size) === mark) {
      return { from: start - size, to: end + size, text: picked, start: start - size, end: end - size };
    }
    return { from: start, to: end, text: mark + picked + mark, start: start + size, end: end + size };
  }
  // Whole lines, whatever part of them is selected.
  const prefix = PREFIX[format as keyof typeof PREFIX];
  const from = value.lastIndexOf("\n", start - 1) + 1;
  const next = value.indexOf("\n", end);
  const to = next < 0 ? value.length : next;
  const lines = value.slice(from, to).split("\n");
  const has = (line: string) => (format === "list" ? /^\s*- (?!\[[ xX]\] )/.test(line) : line.trimStart().startsWith(prefix));
  const on = lines.every((line) => has(line) || (lines.length > 1 && !line.trim()));
  const text = lines
    .map((line) => {
      if (lines.length > 1 && !line.trim()) return line;
      if (format === "heading") return on ? line.trimStart().slice(prefix.length) : prefix + line.replace(/^#+ /, "");
      return line.replace(LIST_MARK, on ? "$1" : `$1${prefix}`);
    })
    .join("\n");
  const caret = from + text.length;
  return { from, to, text, start: lines.length > 1 ? from : caret, end: caret };
}

/** The text with the tick box of the list item at `offset` flipped, or null
 *  when there is none. */
export function toggleTask(text: string, offset: number): string | null {
  const mark = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/.exec(text.slice(offset));
  if (!mark) return null;
  const at = offset + mark[0].length - 2;
  return text.slice(0, at) + (mark[1] === " " ? "x" : " ") + text.slice(at + 1);
}
