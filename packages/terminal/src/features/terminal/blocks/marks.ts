/**
 * Reads the marks our shell integration prints (crates/thock-terminal/src/
 * integration.rs) out of the terminal's stream. Pure: the stream may be cut
 * anywhere, and any cutting gives the same events (marks.test.ts).
 *
 * A mark counts only with the word given to this shell: anything else, marks of
 * other programs included, is output like the rest.
 */
export type TermEvent =
  /** Output for an emulator, escape sequences included. */
  | { type: "data"; data: string }
  /** The shell is back at its prompt. */
  | { type: "prompt" }
  /** The text of the command about to start. */
  | { type: "command"; text: string }
  | { type: "start" }
  | { type: "end"; exit: number | null }
  | { type: "cwd"; path: string }
  /** A terminal mode was switched (`KITTY_KEYS` for the keyboard protocol). */
  | { type: "mode"; code: number; on: boolean };

export const KITTY_KEYS = -1;
/** Modes the block view cares about: alternate screen, keys, mouse, focus, bracketed paste. */
const MODES = new Set([1, 47, 1000, 1002, 1003, 1004, 1047, 1049, 2004]);

/** Longer than any mark of ours: a sequence that never ends is let through. */
const MAX_OSC = 32_768;
const MAX_CSI = 256;

const ESC = "\x1b";
// Parameters, intermediates, final byte.
const CSI = /^\x1b\[([\x30-\x3f]*)([\x20-\x2f]*)([\x40-\x7e])/;
const CSI_PART = /^\x1b\[[\x30-\x3f]*[\x20-\x2f]*$/;

function unescape(text: string): string {
  return text.replace(/\\(?:x([0-9a-f]{2})|\\)/gi, (_, hex?: string) =>
    hex ? String.fromCharCode(Number.parseInt(hex, 16)) : "\\");
}

export class MarkScanner {
  /** The start of a sequence whose end has not arrived. */
  private rest = "";
  private readonly suffix: string;

  constructor(nonce: string) {
    this.suffix = `;kitsubi=${nonce}`;
  }

  push(chunk: string): TermEvent[] {
    const text = this.rest + chunk;
    this.rest = "";
    const events: TermEvent[] = [];
    let plain = 0;
    const flush = (to: number) => {
      if (to <= plain) return;
      const data = text.slice(plain, to);
      const last = events[events.length - 1];
      if (last?.type === "data") last.data += data;
      else events.push({ type: "data", data });
    };

    let at = text.indexOf(ESC);
    while (at >= 0) {
      const kind = text[at + 1];
      if (kind === undefined) {
        flush(at);
        this.rest = text.slice(at);
        return events;
      }
      if (kind === "]") {
        const end = oscEnd(text, at + 2);
        if (end === null) {
          if (!couldBeOurs(text, at + 2) || text.length - at > MAX_OSC) {
            at = text.indexOf(ESC, at + 1);
            continue;
          }
          flush(at);
          this.rest = text.slice(at);
          return events;
        }
        const mark = end.complete && end.next - at <= MAX_OSC ? this.read(text.slice(at + 2, end.body)) : null;
        if (mark) {
          flush(at);
          events.push(mark);
          plain = end.next;
        }
        at = text.indexOf(ESC, end.next);
        continue;
      }
      if (kind === "[") {
        // Bounded: a CSI is short, and the text after it can be long.
        const head = text.slice(at, at + MAX_CSI);
        const csi = CSI.exec(head);
        if (!csi) {
          if (head.length < MAX_CSI && CSI_PART.test(head)) {
            flush(at);
            this.rest = text.slice(at);
            return events;
          }
          at = text.indexOf(ESC, at + 1);
          continue;
        }
        const next = at + csi[0].length;
        const modes = modesOf(csi[1], csi[2], csi[3]);
        if (modes.length > 0) {
          flush(next);
          plain = next;
          events.push(...modes);
        }
        at = text.indexOf(ESC, next);
        continue;
      }
      at = text.indexOf(ESC, at + 1);
    }
    flush(text.length);
    return events;
  }

  /** The mark in an OSC's text; null when it is not one of ours. */
  private read(body: string): TermEvent | null {
    if (!body.endsWith(this.suffix)) return null;
    const mark = body.slice(0, -this.suffix.length);
    if (mark === "133;A") return { type: "prompt" };
    if (mark === "133;C") return { type: "start" };
    if (mark.startsWith("133;D")) {
      const exit = Number.parseInt(mark.slice(6), 10);
      return { type: "end", exit: Number.isNaN(exit) ? null : exit };
    }
    if (mark.startsWith("633;E;")) return { type: "command", text: unescape(mark.slice(6)) };
    if (mark.startsWith("633;P;Cwd=")) return { type: "cwd", path: unescape(mark.slice(10)) };
    return null;
  }
}

/** Where an OSC ends: at BEL or ESC \, or, cut short, at another escape or a
 *  cancel. Null when the end has not arrived. */
function oscEnd(text: string, from: number): { body: number; next: number; complete: boolean } | null {
  for (let i = from; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x07) return { body: i, next: i + 1, complete: true };
    if (code === 0x18 || code === 0x1a) return { body: i, next: i + 1, complete: false };
    if (code !== 0x1b) continue;
    if (i + 1 === text.length) return null;
    return text[i + 1] === "\\" ? { body: i, next: i + 2, complete: true } : { body: i, next: i, complete: false };
  }
  return null;
}

/** Whether an unfinished OSC may still turn out to be a mark: the others (a
 *  title, a picture) are not held back until their end. */
function couldBeOurs(text: string, from: number): boolean {
  const head = text.slice(from, from + 4);
  return "133;".startsWith(head) || "633;".startsWith(head);
}

function modesOf(params: string, intermediates: string, final: string): TermEvent[] {
  if (intermediates) return [];
  if (final === "u" && (params[0] === ">" || params[0] === "<")) {
    return [{ type: "mode", code: KITTY_KEYS, on: params[0] === ">" }];
  }
  if ((final !== "h" && final !== "l") || params[0] !== "?") return [];
  return params
    .slice(1)
    .split(";")
    .map(Number)
    .filter((code) => MODES.has(code))
    .map((code) => ({ type: "mode", code, on: final === "h" }));
}
