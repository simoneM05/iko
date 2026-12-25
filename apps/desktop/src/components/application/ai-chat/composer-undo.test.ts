// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ComposerUndo, undoKey } from "@thock/chat/components/application/ai-chat/composer-undo";

const KEY = "claude/a";

function type(undo: ComposerUndo, text: string, from = "", at = 1_000): number {
  let written = from;
  for (const letter of text) {
    written += letter;
    at += 50;
    undo.edit(KEY, written, written.length, at);
  }
  return at;
}

describe("ComposerUndo", () => {
  it("takes back a word at a time, and gives it back", () => {
    const undo = new ComposerUndo();
    type(undo, "one two");
    const seen: string[] = [];
    for (let step = undo.undo(KEY); step; step = undo.undo(KEY)) seen.push(step.text);
    expect(seen).toEqual(["one", ""]);
    const again: string[] = [];
    for (let step = undo.redo(KEY); step; step = undo.redo(KEY)) again.push(step.text);
    expect(again).toEqual(["one", "one two"]);
  });

  it("a pause and a paste start a step of their own", () => {
    const undo = new ComposerUndo();
    const at = type(undo, "ab");
    type(undo, "c", "ab", at + 5_000);
    undo.edit(KEY, "abc pasted", 10, at + 5_100);
    expect(undo.undo(KEY)?.text).toBe("abc");
    expect(undo.undo(KEY)?.text).toBe("ab");
    expect(undo.undo(KEY)?.text).toBe("");
  });

  it("writing after an undo forgets what was ahead", () => {
    const undo = new ComposerUndo();
    undo.edit(KEY, "first text", 10);
    undo.undo(KEY);
    undo.edit(KEY, "second text", 11);
    expect(undo.redo(KEY)).toBeNull();
    expect(undo.undo(KEY)?.text).toBe("");
  });

  it("every conversation has its own, and sending empties it", () => {
    const undo = new ComposerUndo();
    undo.edit(KEY, "mine", 4);
    undo.show("codex/b", "");
    expect(undo.undo("codex/b")).toBeNull();
    undo.show(KEY, "");
    expect(undo.undo(KEY)).toBeNull();
  });

  it("a change from outside can be undone too", () => {
    const undo = new ComposerUndo();
    undo.edit(KEY, "see [Photo 1] here", 18);
    undo.show(KEY, "see here");
    expect(undo.undo(KEY)?.text).toBe("see [Photo 1] here");
  });

  it("whatever is written, undo to the start and redo to the end meet the same texts", () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let run = 0; run < 200; run++) {
      const undo = new ComposerUndo();
      let text = "";
      let now = 1_000;
      for (let i = 0; i < 40; i++) {
        now += random(1_500);
        const at = random(text.length + 1);
        const added = ["a", " ", "漢字", "🙂", "paste of words"][random(5)];
        text = random(4) === 0 ? text.slice(0, at) : text.slice(0, at) + added + text.slice(at);
        undo.edit(KEY, text, random(text.length + 1), now);
        if (random(6) === 0) text = undo.undo(KEY)?.text ?? text;
      }
      const back = [text];
      for (let step = undo.undo(KEY); step; step = undo.undo(KEY)) back.push(step.text);
      expect(back.at(-1)).toBe("");
      const forth = [""];
      while (forth.length < back.length) forth.push(undo.redo(KEY)!.text);
      expect(forth).toEqual([...back].reverse());
    }
  });
});

describe("undoKey", () => {
  const key = (name: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "shiftKey" | "altKey", boolean>>) =>
    undoKey({ key: name, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
  it("knows the usual keys and nothing else", () => {
    expect(key("z", { ctrlKey: true })).toBe("undo");
    expect(key("z", { metaKey: true })).toBe("undo");
    expect(key("Z", { ctrlKey: true, shiftKey: true })).toBe("redo");
    expect(key("y", { ctrlKey: true })).toBe("redo");
    expect(key("z", {})).toBeNull();
    expect(key("z", { ctrlKey: true, altKey: true })).toBeNull();
  });
});
