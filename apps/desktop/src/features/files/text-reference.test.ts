import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { parseTextReferenceLocation, selectedLines } from "@thock/files/features/files/text-reference";

describe("file text references", () => {
  it("takes the exact reversed selection and excludes the next line at its start", () => {
    const state = EditorState.create({
      doc: "one\n  中文🙂\n  two\nthree",
      selection: { anchor: 17, head: 4 },
    });
    expect(selectedLines(state)).toEqual({ from: 2, to: 3, text: "  中文🙂\n  two\n" });
  });

  it("reads the lines of a reference in the history", () => {
    expect(parseTextReferenceLocation("./src/有 空格.ts#L2-L3")).toEqual({ path: "src/有 空格.ts", from: 2, to: 3 });
  });

  it("ignores empty selections and rejects invalid history locations", () => {
    const state = EditorState.create({ doc: "example" });
    expect(selectedLines(state)).toBeNull();
    expect(parseTextReferenceLocation("./src/../secret#L1")).toBeNull();
    expect(parseTextReferenceLocation("./file.ts#L3-L2")).toBeNull();
    expect(parseTextReferenceLocation("./file.ts#L99999999999999999")).toBeNull();
  });
});
