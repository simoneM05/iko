// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import type { Terminal } from "@xterm/xterm";
import { BOLD, createScreen, MAX_ROWS, RGB, type Screen } from "@thock/terminal/features/terminal/blocks/screen";

let Emulator: typeof Terminal;
beforeAll(async () => {
  const mod = (await import("@xterm/xterm")) as unknown as { Terminal?: typeof Terminal; default?: { Terminal: typeof Terminal } };
  Emulator = mod.Terminal ?? mod.default!.Terminal;
});

const replies: string[] = [];
const open = (cols = 40, rows = 5, scrollback?: number) => {
  replies.length = 0;
  return createScreen({ Terminal: Emulator, cols, rows, scrollback, reply: (data) => replies.push(data), colors: () => ({ background: "#0d0d0d" }) });
};
const feed = (screen: Screen, data: string) => new Promise<void>((done) => screen.write(data, done));
const text = (screen: Screen) => screen.read().lines.map((line) => line.text);

describe("output of a command", () => {
  it("a progress bar is one line, a backspace takes a character away", async () => {
    const screen = open();
    await feed(screen, "10%\r50%\r100% done\r\nabx\b\x1b[Kc\r\n");
    expect(text(screen)).toEqual(["100% done", "abc"]);
  });

  it("clearing the screen leaves what comes after it", async () => {
    const screen = open();
    await feed(screen, "old\r\n\x1b[2J\x1b[Hnew\r\n");
    expect(text(screen)).toEqual(["new"]);
  });

  it("a line wrapped by the width is one line, and keeps its colours", async () => {
    const screen = open(10);
    await feed(screen, "\x1b[1;31m0123456789abcde\x1b[0m \x1b[38;2;1;2;3mrgb\x1b[0m\r\n");
    const [line] = screen.read().lines;
    expect(line.text).toBe("0123456789abcde rgb");
    expect(line.spans[0]).toEqual({ text: "0123456789abcde", fg: 1, bg: -1, flags: BOLD });
    expect(line.spans[2]).toMatchObject({ text: "rgb", fg: RGB + 0x010203 });
  });

  it("lines that did not change are the same objects at the next reading", async () => {
    const screen = open();
    await feed(screen, "one\r\ntwo\r\n");
    const before = screen.read().lines;
    await feed(screen, Array.from({ length: 20 }, (_, i) => `n${i}\r\n`).join(""));
    const after = screen.read().lines;
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(new Set(after.map((line) => line.id)).size).toBe(22);
  });

  it("keeps the end of a long output and says that the start is gone", async () => {
    const screen = open();
    await feed(screen, Array.from({ length: MAX_ROWS + 500 }, (_, i) => `line ${i}\r\n`).join(""));
    const { lines, truncated } = screen.read();
    expect(truncated).toBe(true);
    expect(lines.length).toBeLessThanOrEqual(MAX_ROWS + 5);
    expect(lines[lines.length - 1].text).toBe(`line ${MAX_ROWS + 499}`);
  });

  it("a full-screen program leaves nothing, and gets the background it asks for", async () => {
    const screen = open();
    await feed(screen, "before\r\n\x1b[?1049h\x1b]11;?\x07FULL");
    expect(text(screen)).toEqual([]);
    await feed(screen, "\x1b[?1049lafter\r\n");
    expect(text(screen)).toEqual(["before", "after"]);
    expect(replies).toContain("\x1b]11;rgb:0d0d/0d0d/0d0d\x1b\\");
  });
});
