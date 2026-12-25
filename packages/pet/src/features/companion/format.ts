import { scanJson, type JsonFault } from "./json-scan";
import {
  modelById,
  modelsWith,
  MODELS,
  type Character,
  type Model,
  type ModelId,
  type Palette,
  type Slot,
} from "./models";

/**
 * The companion's own file: a short JSON of names and numbers. Data only: a
 * piece is always a name of the catalogue, so a file from somebody else can
 * draw nothing the app does not already know, and can run nothing.
 */

export type PieceSlot = "head" | "mouth" | "sides" | "base" | "details";
export type PieceName = ModelId | "none";

export const PIECE_SLOTS: readonly PieceSlot[] = ["head", "mouth", "sides", "base", "details"];

export interface Companion {
  name: string;
  shape: { body: ModelId; width: number; height: number };
  /** `spacing` and `position` missing: where the body puts the eyes. */
  face: { type: ModelId; eyes: number; spacing?: number; position?: number };
  parts: Record<PieceSlot, PieceName> & { buddy: ModelId };
  colors: Palette;
  character: Character;
}

/** Same cap as the backend (companion.rs). */
export const MAX_COMPANION_BYTES = 64 * 1024;
export const MAX_NAME = 14;

export type FieldRule =
  | { kind: "name" }
  | { kind: "choice"; options: readonly string[] }
  | { kind: "number"; min: number; max: number; step: number }
  | { kind: "color" }
  | { kind: "boolean" };

const number = (min: number, max: number, step: number): FieldRule => ({ kind: "number", min, max, step });
const piece = (slot: Slot, none: boolean): FieldRule => ({
  kind: "choice",
  options: none ? ["none", ...modelsWith(slot)] : modelsWith(slot),
});
const color: FieldRule = { kind: "color" };

/** Every key a file may hold, by its dotted path. */
export const RULES: ReadonlyMap<string, FieldRule> = new Map<string, FieldRule>([
  ["name", { kind: "name" }],
  ["shape.body", piece("body", false)],
  ["shape.width", number(0.7, 1.4, 0.05)],
  ["shape.height", number(0.7, 1.35, 0.05)],
  ["face.type", piece("face", false)],
  ["face.eyes", number(0.6, 1.7, 0.1)],
  ["face.spacing", number(8, 44, 1)],
  ["face.position", number(25, 110, 1)],
  ["parts.head", piece("head", true)],
  ["parts.mouth", piece("mouth", true)],
  ["parts.sides", piece("sides", true)],
  ["parts.base", piece("base", true)],
  ["parts.details", piece("details", true)],
  ["parts.buddy", piece("buddy", false)],
  ["colors.body", color],
  ["colors.dark", color],
  ["colors.light", color],
  ["colors.glow", color],
  ["character.jump", number(0, 2, 0.1)],
  ["character.softness", number(0, 2, 0.1)],
  ["character.floats", { kind: "boolean" }],
]);

const SECTIONS = [...new Set([...RULES.keys()].map((key) => key.split(".")[0]!))];

/** What is wrong, without where. `suggestion`: the closest name that exists. */
type Fault =
  | { code: JsonFault | "notObject" | "noBody" | "color" | "boolean" | "tooLarge" }
  | { code: "unknownKey" | "unknownValue"; value: string; suggestion?: string }
  | { code: "section"; value: string }
  | { code: "range"; min: number; max: number }
  | { code: "name"; max: number };

/** `line` is zero-based. */
export type CompanionError = Fault & { line: number };

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length]!;
}

function closest(word: string, options: readonly string[]): { suggestion?: string } {
  if (word.length > 40) return {};
  const best = options
    .map((option) => [distance(word.toLowerCase(), option), option] as const)
    .sort((a, b) => a[0] - b[0])[0];
  return best && best[0] < 4 && best[0] < best[1].length ? { suggestion: best[1] } : {};
}

function faultOf(rule: FieldRule, value: unknown): Fault | null {
  switch (rule.kind) {
    case "name":
      return typeof value === "string" && [...value].length <= MAX_NAME ? null : { code: "name", max: MAX_NAME };
    case "choice":
      return typeof value === "string" && rule.options.includes(value)
        ? null
        : { code: "unknownValue", value: shown(value), ...closest(shown(value), rule.options) };
    case "number":
      return typeof value === "number" && value >= rule.min && value <= rule.max
        ? null
        : { code: "range", min: rule.min, max: rule.max };
    case "color":
      return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? null : { code: "color" };
    case "boolean":
      return typeof value === "boolean" ? null : { code: "boolean" };
  }
}

function shown(value: unknown): string {
  const text = typeof value === "string" ? value : (JSON.stringify(value) ?? "");
  return text.length > 24 ? `${text.slice(0, 24)}…` : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type CheckResult =
  | { ok: true; companion: Companion }
  | { ok: false; error: CompanionError };

/** Reads and checks a file. Anything unknown is refused, never ignored. */
export function checkCompanion(text: string): CheckResult {
  const fail = (error: CompanionError): CheckResult => ({ ok: false, error });
  if (text.length > MAX_COMPANION_BYTES) return fail({ code: "tooLarge", line: 0 });
  const { fault, lines } = scanJson(text);
  if (fault) return fail({ code: fault.kind, line: fault.line });
  const root: unknown = JSON.parse(text);
  if (!isRecord(root)) return fail({ code: "notObject", line: 0 });
  const values = new Map<string, unknown>();
  for (const [section, content] of Object.entries(root)) {
    const line = lines.get(section) ?? 0;
    if (!SECTIONS.includes(section)) {
      return fail({ code: "unknownKey", value: shown(section), line, ...closest(section, SECTIONS) });
    }
    if (section !== "name" && !isRecord(content)) return fail({ code: "section", value: section, line });
    const entries = section === "name"
      ? [["name", content] as const]
      : Object.entries(content as Record<string, unknown>).map(([key, value]) => [`${section}.${key}`, value] as const);
    for (const [path, value] of entries) {
      const at = lines.get(path) ?? line;
      const rule = RULES.get(path);
      if (!rule) {
        const key = path.slice(section.length + 1);
        const siblings = [...RULES.keys()].filter((name) => name.startsWith(`${section}.`)).map((name) => name.slice(section.length + 1));
        return fail({ code: "unknownKey", value: shown(key), line: at, ...closest(key, siblings) });
      }
      const wrong = faultOf(rule, value);
      if (wrong) return fail({ ...wrong, line: at });
      values.set(path, value);
    }
  }
  if (!values.has("shape.body")) return fail({ code: "noBody", line: lines.get("shape") ?? 0 });
  return { ok: true, companion: complete(values) };
}

/** What a file leaves out is taken from the model of its body. */
function complete(values: ReadonlyMap<string, unknown>): Companion {
  const body = values.get("shape.body") as ModelId;
  const model = modelById(body);
  const base = companionOf(model, "");
  const get = <T>(path: string, fallback: T): T => (values.has(path) ? (values.get(path) as T) : fallback);
  const spacing = get<number | undefined>("face.spacing", undefined);
  const position = get<number | undefined>("face.position", undefined);
  return {
    name: get("name", ""),
    shape: { body, width: get("shape.width", 1), height: get("shape.height", 1) },
    face: {
      type: get("face.type", body),
      eyes: get("face.eyes", 1),
      ...(spacing === undefined ? {} : { spacing }),
      ...(position === undefined ? {} : { position }),
    },
    parts: {
      head: get("parts.head", "none"),
      mouth: get("parts.mouth", "none"),
      sides: get("parts.sides", "none"),
      base: get("parts.base", "none"),
      details: get("parts.details", "none"),
      buddy: get("parts.buddy", body),
    },
    colors: {
      body: get("colors.body", base.colors.body),
      dark: get("colors.dark", base.colors.dark),
      light: get("colors.light", base.colors.light),
      glow: get("colors.glow", base.colors.glow),
    },
    character: {
      jump: get("character.jump", base.character.jump),
      softness: get("character.softness", base.character.softness),
      floats: get("character.floats", base.character.floats),
    },
  };
}

/** A model of the catalogue written as a companion of its own. */
export function companionOf(model: Model, name: string): Companion {
  const own = (slot: PieceSlot): PieceName => (model.parts.some((part) => part.group === slot) ? model.id : "none");
  return {
    name,
    shape: { body: model.id, width: 1, height: 1 },
    face: { type: model.id, eyes: 1, spacing: model.eyes.x, position: -model.eyes.y },
    parts: {
      head: own("head"),
      mouth: own("mouth"),
      sides: own("sides"),
      base: own("base"),
      details: own("details"),
      buddy: model.id,
    },
    colors: { ...model.palettes[0]! },
    character: { ...model.character },
  };
}

export function companionText(companion: Companion): string {
  return JSON.stringify(companion, null, 2);
}

/** Puts another piece in a slot. A new body brings its own details and lets
 *  the eyes find their place again; a new face brings its own eyes. */
export function withPiece(companion: Companion, slot: Slot, name: PieceName): Companion {
  if (slot === "body") {
    if (name === "none") return companion;
    const { position: _position, ...face } = companion.face;
    return {
      ...companion,
      shape: { ...companion.shape, body: name },
      face,
      parts: { ...companion.parts, details: modelsWith("details").includes(name) ? name : "none" },
    };
  }
  if (slot === "face") {
    return name === "none" ? companion : { ...companion, face: { type: name, eyes: companion.face.eyes } };
  }
  if (slot === "buddy" && name === "none") return companion;
  return { ...companion, parts: { ...companion.parts, [slot]: name } };
}

export function pieceOf(companion: Companion, slot: Slot): PieceName {
  if (slot === "body") return companion.shape.body;
  if (slot === "face") return companion.face.type;
  return companion.parts[slot];
}

/** The dice: another look, same name and same proportions. */
export function randomCompanion(companion: Companion, random: () => number = Math.random): Companion {
  const pick = <T>(options: readonly T[]): T => options[Math.min(options.length - 1, Math.floor(random() * options.length))]!;
  let next = companion;
  for (const slot of ["body", "face", "buddy"] as const) next = withPiece(next, slot, pick(modelsWith(slot)));
  for (const slot of ["head", "sides", "base", "mouth"] as const) {
    next = withPiece(next, slot, pick<PieceName>(["none", ...modelsWith(slot)]));
  }
  return {
    ...next,
    colors: { ...pick(MODELS.flatMap((model) => model.palettes)) },
    character: { jump: pick([0.7, 1, 1.4]), softness: pick([0.5, 0.9, 1.3]), floats: pick([false, false, true]) },
  };
}

/** One `"key": value` line of the text, for the help under the editor. Works
 *  on a text that is still wrong elsewhere. */
export interface FieldLine {
  path: string;
  rule: FieldRule;
  before: string;
  value: string;
  after: string;
}

export function fieldAtLine(text: string, line: number): FieldLine | null {
  let section = "";
  const rows = text.split("\n");
  for (let i = 0; i <= line && i < rows.length; i++) {
    const row = rows[i]!;
    const open = /^\s*"([^"]*)"\s*:\s*\{\s*$/.exec(row);
    if (open) {
      section = open[1]!;
      continue;
    }
    if (/^\s*\}/.test(row)) {
      section = "";
      continue;
    }
    if (i !== line) continue;
    const field = /^(\s*"([^"]*)"\s*:\s*)(.*?)(,?\s*)$/.exec(row);
    if (!field) return null;
    const path = section ? `${section}.${field[2]!}` : field[2]!;
    const rule = RULES.get(path);
    return rule ? { path, rule, before: field[1]!, value: field[3]!, after: field[4]! } : null;
  }
  return null;
}

/** The text with that line's value replaced, and where the caret goes. */
export function replaceValue(text: string, line: number, value: string): { text: string; caret: number } | null {
  const field = fieldAtLine(text, line);
  if (!field) return null;
  const rows = text.split("\n");
  rows[line] = field.before + value + field.after;
  const caret = rows.slice(0, line + 1).join("\n").length - field.after.length;
  return { text: rows.join("\n"), caret };
}

/** A file name for "Save as file". */
export function companionFileName(name: string): string {
  const slug = name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${slug || "companion"}.json`;
}
