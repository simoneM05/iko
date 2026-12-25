import type { IBufferCell, IBufferLine, IMarker, Terminal } from "@xterm/xterm";

/**
 * The output of one command, as lines of styled text.
 *
 * It runs through an xterm that is never put on the page. Only a real emulator
 * gets progress bars (\r), backspaces, cursor movements and "clear the screen"
 * right, and one per command means that a program that clears or redraws touches
 * its own block only. When the command ends its lines are kept as plain data
 * and the emulator goes, so a long history costs text, not terminals.
 */

/** What a block keeps, in rows; older ones are dropped and the block says so. */
export const MAX_ROWS = 2000;

export const BOLD = 1;
export const DIM = 2;
export const ITALIC = 4;
export const UNDERLINE = 8;
export const STRIKE = 16;
export const INVERSE = 32;
export const HIDDEN = 64;
/** A colour is DEFAULT, a palette index (0-255), or RGB + 0xrrggbb. */
export const DEFAULT = -1;
export const RGB = 0x1000000;

export interface Span {
  text: string;
  fg: number;
  bg: number;
  /** BOLD | DIM | … */
  flags: number;
}

export interface OutputLine {
  /** The same line keeps its id, and its object, while others come and go. */
  id: number;
  text: string;
  spans: Span[];
}

export interface Output {
  lines: OutputLine[];
  /** Older lines were dropped. */
  truncated: boolean;
}

interface Row {
  wrapped: boolean;
  spans: Span[];
  /** The row as a line of its own (not part of a wrapped one). */
  line: OutputLine;
}

export interface Screen {
  write: (data: string, parsed?: () => void) => void;
  resize: (cols: number, rows: number) => void;
  read: () => Output;
  dispose: () => void;
}

export interface ScreenOptions {
  Terminal: typeof Terminal;
  cols: number;
  rows: number;
  /** Rows kept above the screen. */
  scrollback?: number;
  /** An answer to a question of the program (cursor position, colours…). */
  reply: (data: string) => void;
  colors: () => { foreground?: string; background?: string };
}

export function createScreen({ Terminal: Emulator, cols, rows, scrollback = MAX_ROWS, reply, colors }: ScreenOptions): Screen {
  const term = new Emulator({ cols, rows, scrollback });
  term.onData(reply);
  // Off the page xterm knows no colours: programs ask, to fit a dark or light one.
  for (const [code, name] of [[10, "foreground"], [11, "background"]] as const) {
    term.parser.registerOscHandler(code, (data) => {
      const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(colors()[name] ?? "");
      if (data !== "?" || !hex) return false;
      reply(`\x1b]${code};rgb:${hex[1]}${hex[1]}/${hex[2]}${hex[2]}/${hex[3]}${hex[3]}\x1b\\`);
      return true;
    });
  }
  const top = scrollback > 0 ? term.registerMarker(0) : undefined;
  const cell = term.buffer.normal.getNullCell();

  // Rows that scrolled off the screen do not change any more: they are read
  // once. `anchor` marks the last of them, to see how many xterm dropped.
  let above: Row[] = [];
  let anchor: IMarker | undefined;
  /** Id of the first row in the buffer. */
  let first = 0;
  let last: Output = { lines: [], truncated: false };

  const forget = () => {
    first += above.length;
    above = [];
    anchor?.dispose();
    anchor = undefined;
  };

  return {
    write: (data, parsed) => term.write(data, parsed),
    resize: (nextCols, nextRows) => {
      if (nextCols === term.cols && nextRows === term.rows) return;
      forget();
      term.resize(nextCols, nextRows);
    },
    read: () => {
      // A full-screen program: what it draws is not output.
      if (term.buffer.active.type === "alternate") return last;
      const buffer = term.buffer.normal;
      if (anchor && !anchor.isDisposed) {
        const gone = Math.max(0, above.length - 1 - anchor.line);
        above.splice(0, gone);
        first += gone;
      } else if (anchor) forget();
      const rowAt = (y: number): Row | null => {
        const line = buffer.getLine(y);
        return line ? readRow(line, cell, first + y) : null;
      };
      for (let y = above.length; y < buffer.baseY; y += 1) {
        const row = rowAt(y);
        if (row) above.push(row);
      }
      anchor?.dispose();
      anchor = above.length > 0
        ? term.registerMarker(above.length - 1 - (buffer.baseY + buffer.cursorY))
        : undefined;
      const all = [...above];
      for (let y = buffer.baseY; y < buffer.length; y += 1) {
        const row = rowAt(y);
        if (row) all.push(row);
      }
      const lines = toLines(all, last.lines);
      const full = buffer.length >= scrollback + term.rows;
      // Clearing the terminal empties it down to the screen: nothing is missing then.
      const dropped = full ? top !== undefined && top.isDisposed : last.truncated && buffer.length > term.rows;
      last = { lines, truncated: dropped };
      return last;
    },
    dispose: () => term.dispose(),
  };
}

function readRow(line: IBufferLine, cell: IBufferCell, id: number): Row {
  const spans: Span[] = [];
  let current: Span | null = null;
  for (let x = 0; x < line.length; x += 1) {
    const at = line.getCell(x, cell);
    // The second half of a wide character.
    if (!at || at.getWidth() === 0) continue;
    const fg = at.isFgDefault() ? DEFAULT : at.isFgRGB() ? RGB + at.getFgColor() : at.getFgColor();
    const bg = at.isBgDefault() ? DEFAULT : at.isBgRGB() ? RGB + at.getBgColor() : at.getBgColor();
    const flags =
      (at.isBold() ? BOLD : 0) | (at.isDim() ? DIM : 0) | (at.isItalic() ? ITALIC : 0) |
      (at.isUnderline() ? UNDERLINE : 0) | (at.isStrikethrough() ? STRIKE : 0) |
      (at.isInverse() ? INVERSE : 0) | (at.isInvisible() ? HIDDEN : 0);
    const text = at.getChars() || " ";
    if (current && current.fg === fg && current.bg === bg && current.flags === flags) current.text += text;
    else spans.push((current = { text, fg, bg, flags }));
  }
  return { wrapped: line.isWrapped, spans, line: makeLine(id, spans) };
}

/** Without the empty cells at its right. */
function makeLine(id: number, cells: readonly Span[]): OutputLine {
  const spans = [...cells];
  while (spans.length > 0) {
    const span = spans[spans.length - 1];
    if (span.bg !== DEFAULT || span.flags & (INVERSE | UNDERLINE | STRIKE)) break;
    const text = span.text.trimEnd();
    if (text === span.text) break;
    spans.pop();
    if (text) {
      spans.push({ ...span, text });
      break;
    }
  }
  return { id, text: spans.map((span) => span.text).join(""), spans };
}

/** Rows broken only by the width of the terminal are one line again: the page
 *  wraps it by its own width. */
function toLines(rows: readonly Row[], previous: readonly OutputLine[]): OutputLine[] {
  const before = new Map(previous.map((line) => [line.id, line]));
  const lines: OutputLine[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    let line = rows[i].line;
    if (rows[i + 1]?.wrapped) {
      const spans = [...rows[i].spans];
      while (rows[i + 1]?.wrapped) {
        i += 1;
        for (const span of rows[i].spans) {
          const end = spans[spans.length - 1];
          if (end && sameStyle(end, span)) spans[spans.length - 1] = { ...end, text: end.text + span.text };
          else spans.push(span);
        }
      }
      line = makeLine(line.id, spans);
    }
    const old = before.get(line.id);
    lines.push(old && sameLine(old, line) ? old : line);
  }
  while (lines.length > 0 && lines[lines.length - 1].text.trim() === "") lines.pop();
  return lines;
}

function sameLine(a: OutputLine, b: OutputLine): boolean {
  if (a === b) return true;
  return a.text === b.text && a.spans.length === b.spans.length
    && a.spans.every((span, i) => span.text === b.spans[i].text && sameStyle(span, b.spans[i]));
}

function sameStyle(a: Span, b: Span): boolean {
  return a.fg === b.fg && a.bg === b.bg && a.flags === b.flags;
}
