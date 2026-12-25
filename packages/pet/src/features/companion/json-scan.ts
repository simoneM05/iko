/**
 * Finds where a JSON text is wrong, on its own: every web engine words its
 * JSON.parse errors differently and WebKit gives no position at all. It also
 * records the line of every key, so an error about a value can point at it.
 */

export type JsonFault =
  | "missingComma"
  | "extraComma"
  | "missingQuote"
  | "missingColon"
  | "missingEnd"
  | "badValue";

export interface JsonScan {
  fault: { kind: JsonFault; line: number } | null;
  /** Dotted key path → zero-based line where the key is written. */
  lines: Map<string, number>;
}

/** Deep enough for any companion, small enough for any call stack. */
const MAX_DEPTH = 32;
const LITERAL = /(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\w.+-])/y;

class Fault extends Error {
  constructor(readonly kind: JsonFault, readonly at: number) {
    super(kind);
  }
}

export function scanJson(text: string): JsonScan {
  const lines = new Map<string, number>();
  let pos = 0;
  const lineAt = (offset: number) => {
    let line = 0;
    for (let i = 0; i < offset && i < text.length; i++) if (text[i] === "\n") line++;
    return line;
  };
  const space = () => {
    while (pos < text.length && " \t\r\n".includes(text[pos]!)) pos++;
  };
  const string = (): string => {
    const start = pos++;
    for (; pos < text.length; pos++) {
      const char = text[pos];
      if (char === "\\") {
        pos++;
        continue;
      }
      if (char === "\n") break;
      if (char === '"') {
        pos++;
        try {
          return JSON.parse(text.slice(start, pos)) as string;
        } catch {
          throw new Fault("badValue", start);
        }
      }
    }
    throw new Fault("missingQuote", start);
  };
  /** After an entry: a comma and one more, or the end of the block. */
  const next = (close: string, lastEnd: number): boolean => {
    space();
    if (pos >= text.length) throw new Fault("missingEnd", lastEnd);
    if (text[pos] === close) {
      pos++;
      return false;
    }
    if (text[pos] !== ",") throw new Fault("missingComma", lastEnd);
    const comma = pos++;
    space();
    if (text[pos] === close) throw new Fault("extraComma", comma);
    return true;
  };
  const value = (path: string, depth: number): void => {
    space();
    if (pos >= text.length) throw new Fault("missingEnd", Math.max(0, text.trimEnd().length - 1));
    if (depth > MAX_DEPTH) throw new Fault("badValue", pos);
    const char = text[pos];
    if (char === '"') {
      string();
      return;
    }
    if (char === "{" || char === "[") {
      const close = char === "{" ? "}" : "]";
      pos++;
      space();
      if (text[pos] === close) {
        pos++;
        return;
      }
      for (let index = 0, more = true; more; index++) {
        space();
        let child = `${path}.${index}`;
        if (char === "{") {
          if (pos >= text.length) throw new Fault("missingEnd", text.trimEnd().length - 1);
          if (text[pos] !== '"') throw new Fault("missingQuote", pos);
          const at = pos;
          const key = string();
          child = path ? `${path}.${key}` : key;
          lines.set(child, lineAt(at));
          space();
          if (text[pos] !== ":") throw new Fault("missingColon", at);
          pos++;
        }
        value(child, depth + 1);
        more = next(close, pos - 1);
      }
      return;
    }
    LITERAL.lastIndex = pos;
    const literal = LITERAL.exec(text);
    if (!literal) throw new Fault(/^[A-Za-z#]/.test(char!) ? "missingQuote" : "badValue", pos);
    pos += literal[0].length;
  };
  try {
    value("", 0);
    space();
    if (pos < text.length) throw new Fault("badValue", pos);
    return { fault: null, lines };
  } catch (error) {
    if (!(error instanceof Fault)) throw error;
    return { fault: { kind: error.kind, line: lineAt(error.at) }, lines };
  }
}
