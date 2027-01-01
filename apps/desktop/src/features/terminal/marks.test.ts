// @vitest-environment node
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MarkScanner, type TermEvent } from "@thock/terminal/features/terminal/blocks/marks";

const NONCE = "0123456789abcdef0123456789abcdef";
const mark = (body: string, nonce = NONCE) => `\x1b]${body};kitsubi=${nonce}\x07`;

/** Neighbouring data events are one: where the stream was cut is not information. */
function merged(events: TermEvent[]): TermEvent[] {
  const out: TermEvent[] = [];
  for (const event of events) {
    const last = out[out.length - 1];
    if (event.type === "data" && last?.type === "data") out[out.length - 1] = { type: "data", data: last.data + event.data };
    else out.push({ ...event });
  }
  return out;
}
const scan = (chunks: string[]) => {
  const scanner = new MarkScanner(NONCE);
  return merged(chunks.flatMap((chunk) => scanner.push(chunk)));
};

const PIECES = [
  mark("133;A"),
  mark("133;C"),
  mark("133;D;0"),
  mark("133;D;127"),
  mark("633;E;echo \\x3b \\\\ hi"),
  mark("633;P;Cwd=/tmp/a\\x20b"),
  mark("133;D;0", "somebody else"),
  "\x1b]133;D;0\x07",
  "\x1b]0;a title\x07",
  "\x1b]8;;https://example.com\x1b\\",
  "\x1b[?1049h",
  "\x1b[?1;2004l",
  "\x1b[31mred\x1b[0m",
  "50%\r100%\r\n",
  "ab\b \x1b[2J\x1b[H",
  "\x1b",
  "\x1b[",
  "è 中 🙂",
  "plain text",
];

describe("shell marks", () => {
  it("reads one command from the prompt to its end", () => {
    const stream = `${mark("133;A")}$ ${mark("633;E;printf 'a\\x3bb'")}${mark("133;C")}a;b\r\n${mark("133;D;3")}${mark("633;P;Cwd=/home/me")}`;
    expect(scan([stream])).toEqual([
      { type: "prompt" },
      { type: "data", data: "$ " },
      { type: "command", text: "printf 'a;b'" },
      { type: "start" },
      { type: "data", data: "a;b\r\n" },
      { type: "end", exit: 3 },
      { type: "cwd", path: "/home/me" },
    ]);
  });

  it("gives the same events however the stream is cut (property)", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...PIECES), { maxLength: 12 }),
        fc.array(fc.nat({ max: 400 }), { maxLength: 30 }),
        (pieces, cuts) => {
          const stream = pieces.join("");
          const at = [...new Set(cuts.filter((cut) => cut < stream.length))].sort((a, b) => a - b);
          const chunks = [0, ...at].map((from, i) => stream.slice(from, at[i] ?? stream.length));
          expect(scan(chunks)).toEqual(scan([stream]));
          expect(scan([...stream].flatMap((char) => char.split("")))).toEqual(scan([stream]));
        },
      ),
      { numRuns: 400 },
    );
  });

  it("a program cannot end its block: marks without this shell's word are output", () => {
    const forged = `\x1b]133;D;0\x07${mark("133;D;0", "guess")}${mark("133;A", "")}`;
    expect(scan([forged])).toEqual([{ type: "data", data: forged }]);
  });

  it("a sequence that never ends does not hold the output back", () => {
    const events = scan(["\x1b]0;", "x".repeat(40_000), "end"]);
    const text = events.map((event) => (event.type === "data" ? event.data : "")).join("");
    expect(text).toContain("x".repeat(39_000));
  });
});
