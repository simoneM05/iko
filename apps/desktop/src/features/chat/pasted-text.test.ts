// @vitest-environment node
import { describe, expect, it } from "vitest";
import { isLongPaste, lineCount, newPastedText, splitPastedTexts, withPastedTexts } from "@thock/chat/features/chat/pasted-text";

describe("pasted texts", () => {
  it("come back exactly as they were pasted", () => {
    const bodies = [
      "plain",
      "  indented\n\n\ttabs 🙂 中文\n",
      "\nstarts and ends empty\n\n",
      'has <pasted_text id="zz" lines="1">\nx\n</pasted_text id="zz"> inside',
      "$& $1 \\n",
    ];
    for (const typed of ["", "Look at this", "two\nlines"]) {
      const texts = bodies.map((body, i) => newPastedText(body, i === 0));
      const back = splitPastedTexts(withPastedTexts(typed, texts, "Pasted text"));
      expect(back.texts).toEqual(texts);
      expect(back.text).toBe(typed || "Pasted text");
    }
  });

  it("leaves a message without them alone", () => {
    expect(withPastedTexts("  hi ", [], "lead")).toBe("  hi ");
    const loose = 'I wrote <pasted_text id="a" lines="1"> myself';
    expect(splitPastedTexts(loose)).toEqual({ text: loose, texts: [] });
  });

  it("are long by lines or by characters", () => {
    expect(isLongPaste("x\n".repeat(40))).toBe(true);
    expect(isLongPaste("x\n".repeat(39))).toBe(false);
    expect(isLongPaste("x".repeat(4000))).toBe(true);
    expect(lineCount("a\nb\n")).toBe(2);
  });
});
