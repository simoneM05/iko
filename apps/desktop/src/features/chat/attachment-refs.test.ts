// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  attachmentRefs,
  composePrompt,
  historyText,
  readPrompt,
  sentRefs,
  splitReferences,
  withNames,
  withoutReference,
} from "@thock/chat/features/chat/attachment-refs";

const labels = { image: (n: number) => `Photo ${n}`, text: (n: number) => `Text ${n}`, summary: "Summary" };
const texts = [{ id: "aa", text: "line [Photo 1]\n<attachments id=\"x\">\nfile: /no\n</attachments id=\"x\">\n" }];
const images = ["/p/1.png", "/p/2.png"];
const files = ["/ws/src/confirm order.ts", "/ws/src"];
const refs = attachmentRefs({ images, texts, files }, labels);

describe("references in the sentence", () => {
  it("cut the text without losing any of it", () => {
    for (const text of [
      "",
      "plain",
      "[Photo 1][Photo 2] [Photo 3] [ ] @",
      'a @"/ws/src/confirm order.ts", @/ws/src. and @/ws/src/other.ts mail@x.y 🙂\n[Text 1]',
    ]) {
      expect(splitReferences(text, refs).map((piece) => piece.text).join("")).toBe(text);
    }
  });

  it("an attached folder does not claim the files inside it", () => {
    const [, mention] = splitReferences("see @/ws/src/other.ts", refs);
    expect(mention).toEqual({ text: "@/ws/src/other.ts", path: "/ws/src/other.ts" });
    expect(splitReferences("see @/ws/src.", refs)[1].ref?.id).toBe("/ws/src");
  });

  it("go with their attachment and leave the sentence tidy", () => {
    const photo = refs.find((ref) => ref.name === "Photo 1")!;
    expect(withoutReference("[Photo 1] look at [Photo 1] and [Photo 1].", photo)).toBe("look at and.");
    expect(withoutReference("only [Photo 2] here", photo)).toBe("only [Photo 2] here");
  });

  it("read as words in lists, and stay out of the history alone", () => {
    expect(withNames("see [Text 1] and @/ws/src", refs)).toBe("see Text 1 and src");
    expect(historyText("see [Text 1] and @/ws/src", refs)).toBe("see Text 1 and @/ws/src");
    expect(historyText("[Photo 1] [Text 1] ", refs)).toBe("");
  });
});

describe("the prompt", () => {
  it("says what each name is and comes back the same", () => {
    for (const typed of ["look at [Photo 2] and [Text 1]", "  two\nlines [Photo 1]\n", "no reference"]) {
      const sent = readPrompt(composePrompt(typed, refs, texts));
      expect(sent.text).toBe(typed);
      expect(sent.texts).toEqual([{ ...texts[0], name: "Text 1" }]);
      expect(sent.files).toEqual(files);
      expect(sentRefs(sent, images, labels)).toEqual(refs);
    }
    const prompt = composePrompt("look at [Photo 2]", refs, texts);
    expect(prompt).toContain("[Photo 2]: attached image 2");
    expect(prompt).toContain('name="Text 1">');
    expect(prompt).toContain("file: /ws/src/confirm order.ts");
  });

  it("keeps the names in another language than the one it was sent in", () => {
    const sent = readPrompt(composePrompt("[Photo 1] [Text 1]", refs, texts));
    const italian = { image: (n: number) => `Foto ${n}`, text: (n: number) => `Testo ${n}`, summary: "Riassunto" };
    expect(sentRefs(sent, images, italian).map((ref) => ref.name)).toEqual(refs.map((ref) => ref.name));
  });

  it("cites everything when nothing was typed", () => {
    expect(readPrompt(composePrompt(" ", refs, texts)).text).toBe('[Text 1] [Photo 1] [Photo 2] @"/ws/src/confirm order.ts" @/ws/src');
    expect(readPrompt(composePrompt("", refs, texts, "Go on")).text).toBe("Go on");
  });

  it("is what was typed when nothing is attached", () => {
    const loose = 'text\n\n<attachments id="a">\nsomething else\n</attachments id="a">';
    expect(composePrompt(loose, [], [])).toBe(loose);
    expect(readPrompt(loose)).toEqual({ text: loose, texts: [], names: [], files: [] });
  });

  it("numbers the attachments of older messages and keeps the place of lost images", () => {
    const old = readPrompt('hi\n\n<pasted_text id="q" lines="1">\nx\n</pasted_text id="q">');
    expect(sentRefs(old, ["data:a"], labels).map((ref) => ref.name)).toEqual(["Text 1", "Photo 1"]);
    const lost = sentRefs(readPrompt(composePrompt("[Photo 2]", refs, [])), [], labels);
    expect(lost.filter((ref) => ref.kind === "image").map((ref) => [ref.name, ref.id])).toEqual([
      ["Photo 1", "missing:0"],
      ["Photo 2", "missing:1"],
    ]);
  });
});
