// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  checkCompanion,
  companionFileName,
  companionOf,
  companionText,
  fieldAtLine,
  pieceOf,
  randomCompanion,
  replaceValue,
  withPiece,
  type CompanionError,
} from "@thock/pet/features/companion/format";
import { scanJson } from "@thock/pet/features/companion/json-scan";
import { modelById, MODELS } from "@thock/pet/features/companion/models";

const MIA = companionOf(modelById("core"), "Mia");
const TEXT = companionText(MIA);

/** Same sequence at every run. */
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

/** The error after replacing `from`, and the 1-based line it points at. */
function errorOf(text: string): CompanionError {
  const result = checkCompanion(text);
  if (result.ok) throw new Error("expected an error");
  return result.error;
}
function broken(from: string, to: string): CompanionError {
  expect(TEXT.split(from)).toHaveLength(2);
  return errorOf(TEXT.replace(from, to));
}
/** Zero-based line of the untouched file that holds `part`. */
const lineOf = (part: string) => TEXT.split("\n").findIndex((line) => line.includes(part));

describe("a companion file", () => {
  it("reads back every model as it was written", () => {
    for (const model of MODELS) {
      const companion = companionOf(model, "Name");
      expect(checkCompanion(companionText(companion))).toEqual({ ok: true, companion });
    }
  });

  it("only needs a body: the rest comes from its model, without its extra pieces", () => {
    const result = checkCompanion('{"shape": {"body": "robot"}}');
    if (!result.ok) throw new Error(result.error.code);
    const robot = modelById("robot");
    expect(result.companion.face).toEqual({ type: "robot", eyes: 1 });
    expect(result.companion.parts).toEqual({
      head: "none", mouth: "none", sides: "none", base: "none", details: "none", buddy: "robot",
    });
    expect(result.companion.colors).toEqual(robot.palettes[0]);
    expect(result.companion.character).toEqual(robot.character);
  });

  it.each([
    ["missingComma", '"Mia",', '"Mia"', '"name"'],
    ["extraComma", '"height": 1\n', '"height": 1,\n', '"height"'],
    ["missingQuote", '"Mia",', '"Mia,', '"name"'],
    ["missingQuote", '"name":', "name:", '"name"'],
    ["missingQuote", '"Mia"', "Mia", '"name"'],
    ["missingColon", '"name":', '"name"', '"name"'],
    ["badValue", '"width": 1,', '"width": 01,', '"width"'],
    ["badValue", '"floats": true', '"floats": ', "floats"],
    ["color", '"glow": "#5aa9ff"', '"glow": "blue"', '"glow"'],
    ["boolean", '"floats": true', '"floats": "yes"', '"floats"'],
    ["name", '"Mia"', '"Fifteen letters"', '"name"'],
    ["name", '"Mia"', "3", '"name"'],
  ])("says %s on the line where it is", (code, from, to, place) => {
    const error = broken(from, to);
    expect(error.code).toBe(code);
    // A value left out ends at the bracket of the next line.
    expect(error.line).toBe(lineOf(place) + (to === '"floats": ' ? 1 : 0));
  });

  it("points at the last thing written when the file stops early", () => {
    expect(errorOf(TEXT.slice(0, -2))).toEqual({ code: "missingEnd", line: TEXT.split("\n").length - 2 });
    expect(errorOf("").code).toBe("missingEnd");
  });

  it("suggests the closest name that exists", () => {
    expect(broken('"width"', '"widht"')).toEqual({
      code: "unknownKey", value: "widht", suggestion: "width", line: lineOf('"width"'),
    });
    expect(broken('"body": "core"', '"body": "robott"')).toEqual({
      code: "unknownValue", value: "robott", suggestion: "robot", line: lineOf('"body": "core"'),
    });
    expect(broken('"parts"', '"party"')).toMatchObject({ code: "unknownKey", suggestion: "parts" });
    expect(broken('"body": "core"', '"body": "elephants"')).not.toHaveProperty("suggestion");
  });

  it("refuses values out of their limits instead of bending them", () => {
    expect(broken('"width": 1', '"width": 9')).toEqual({ code: "range", min: 0.7, max: 1.4, line: lineOf('"width"') });
    expect(broken('"width": 1', '"width": "1"').code).toBe("range");
  });

  it("refuses what is not a companion at all", () => {
    expect(errorOf("[]").code).toBe("notObject");
    expect(errorOf('"core"').code).toBe("notObject");
    expect(errorOf("{}").code).toBe("noBody");
    expect(errorOf('{"shape": 3}')).toMatchObject({ code: "section", value: "shape" });
    expect(errorOf('{"shape": {"body": "core"}, "script": {}}').code).toBe("unknownKey");
    expect(errorOf('{"__proto__": {"body": "core"}}').code).toBe("unknownKey");
    expect(errorOf(`{"name": "${"a".repeat(70_000)}"}`).code).toBe("tooLarge");
  });

  it("never takes drawing data: a piece is a name of the catalogue", () => {
    const path = 'M0 0L10 10';
    expect(broken('"sides": "core"', `"sides": "${path}"`).code).toBe("unknownValue");
    expect(broken('"sides": "core"', `"sides": {"d": "${path}"}`).code).toBe("unknownValue");
  });

  it("finds a fault exactly when JSON.parse does", () => {
    const random = sequence(7);
    const pick = (text: string) => text[Math.floor(random() * text.length)]!;
    for (let i = 0; i < 3000; i++) {
      let text = TEXT;
      for (let edits = 1 + Math.floor(random() * 2); edits > 0; edits--) {
        const at = Math.floor(random() * text.length);
        const insert = random() < 0.5 ? pick('{}[]",:0-.e#\\ \n\tx') : "";
        text = text.slice(0, at) + insert + text.slice(at + (random() < 0.7 ? 1 : 0));
      }
      let valid = true;
      try {
        JSON.parse(text);
      } catch {
        valid = false;
      }
      const { fault } = scanJson(text);
      expect({ text, ok: fault === null }).toEqual({ text, ok: valid });
      if (fault) expect(fault.line).toBeLessThan(text.split("\n").length);
    }
  });
});

describe("editing the text", () => {
  it("knows which field a line holds, even while the text is wrong elsewhere", () => {
    const wrong = TEXT.replace('"Mia",', '"Mia');
    expect(fieldAtLine(wrong, lineOf('"width"'))).toMatchObject({
      path: "shape.width", value: "1", rule: { kind: "number", min: 0.7, max: 1.4 },
    });
    // Same key name in two sections.
    expect(fieldAtLine(TEXT, lineOf('"body": "#'))).toMatchObject({ path: "colors.body", rule: { kind: "color" } });
    expect(fieldAtLine(TEXT, lineOf('"shape"'))).toBeNull();
    expect(fieldAtLine(TEXT, 0)).toBeNull();
    expect(fieldAtLine(TEXT, 999)).toBeNull();
  });

  it("replaces only the value, keeps the comma, and puts the caret after it", () => {
    const next = replaceValue(TEXT, lineOf('"body": "core"'), '"pixel"')!;
    expect(next.text).toBe(TEXT.replace('"body": "core"', '"body": "pixel"'));
    expect(next.text.slice(0, next.caret).endsWith('"body": "pixel"')).toBe(true);
    expect(replaceValue(TEXT, 0, "1")).toBeNull();
  });
});

describe("changing pieces", () => {
  it("a new body brings its own details and frees the height of the eyes", () => {
    const next = withPiece(MIA, "body", "cube");
    expect(next.parts.details).toBe("cube");
    expect(next.face).not.toHaveProperty("position");
    expect(withPiece(MIA, "body", "iko").parts.details).toBe("none");
  });

  it("never leaves a companion without a body, a face or a helper", () => {
    for (const slot of ["body", "face", "buddy"] as const) expect(withPiece(MIA, slot, "none")).toBe(MIA);
    expect(pieceOf(withPiece(MIA, "head", "none"), "head")).toBe("none");
  });

  it("the dice always give a valid companion with the same name and size", () => {
    const random = sequence(3);
    for (let i = 0; i < 200; i++) {
      const next = randomCompanion(MIA, random);
      expect(checkCompanion(companionText(next))).toEqual({ ok: true, companion: next });
      expect(next.name).toBe("Mia");
      expect(next.shape.width).toBe(MIA.shape.width);
    }
    expect(checkCompanion(companionText(randomCompanion(MIA, () => 1))).ok).toBe(true);
  });

  it("names the file after the companion", () => {
    expect(companionFileName("Città Òk!")).toBe("citta-ok.json");
    expect(companionFileName("../../x")).toBe("x.json");
    expect(companionFileName("日本")).toBe("companion.json");
  });
});
