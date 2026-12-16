import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { liveDecorations } from "./live-markdown";

/** The text as it reads: hidden marks gone, • and ☐/☑ for the drawn ones.
 *  `|` is the cursor; without it the field is not focused. */
function read(marked: string): string {
  const at = marked.indexOf("|");
  const doc = marked.replace("|", "");
  const state = EditorState.create({ doc, selection: { anchor: Math.max(at, 0) }, extensions: markdown({ base: markdownLanguage }) });
  let out = "";
  let pos = 0;
  liveDecorations(state, at >= 0, [{ from: 0, to: doc.length }]).between(0, doc.length, (from, to, d) => {
    if (d.spec.class || from < pos) return;
    const { widget } = d.spec;
    out += doc.slice(pos, from) + (widget ? ("checked" in widget ? (widget.checked ? "☑" : "☐") : "•") : "");
    pos = to;
  });
  return out + doc.slice(pos);
}

describe("live markdown", () => {
  it("hides the marks of what is not being edited", () => {
    expect(read("## Plan\n\nDo **this** and `that`, see [docs](https://x.y).")).toBe("Plan\n\nDo this and that, see docs.");
    expect(read("- one\n- [ ] two\n- [x] three\n\n1. first")).toBe("• one\n☐ two\n☑ three\n\n1. first");
    expect(read("> said\n\n~~no~~")).toBe("said\n\nno");
  });

  it("shows them where the cursor is, and only there", () => {
    expect(read("**a** and **b|**")).toBe("a and **b**");
    expect(read("## Pl|an\n- [ ] two")).toBe("## Plan\n☐ two");
    expect(read("- [ ] t|wo\n- [ ] three")).toBe("- [ ] two\n☐ three");
  });

  it("leaves code blocks and bare addresses alone", () => {
    const text = "```sh\n# not a title **no**\n```\n\nhttps://x.y";
    expect(read(text)).toBe(text);
  });
});
