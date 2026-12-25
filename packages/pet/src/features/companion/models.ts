/**
 * The eight companions the app ships with, as plain drawing data. Units: the
 * feet stand at (0, 0), y grows downwards, a body is about 110 tall. A custom
 * companion only names pieces of this catalogue (format.ts), it never brings
 * paths of its own.
 */

export const MODEL_IDS = ["iko", "core", "pixel", "terminal", "spark", "cube", "visor", "robot"] as const;
export type ModelId = (typeof MODEL_IDS)[number];

export interface Palette {
  body: string;
  dark: string;
  light: string;
  glow: string;
}

/** A palette entry, a fixed `#rrggbb`, or `auto`: ink that reads on the body. */
export type Paint = string;

export type PartGroup = "head" | "mouth" | "sides" | "base" | "details" | "face";

export interface Part {
  group: PartGroup;
  d: string;
  color: Paint;
  /** Line width: the path is stroked instead of filled. */
  stroke?: number;
  /** How it moves, around `pivot`, by `amount`. */
  move?: "wave" | "spring" | "spin" | "pulse" | "voice" | "blink";
  pivot?: readonly [number, number];
  amount?: number;
  /** Layer: behind the body, clipped inside it, or over the eyes. */
  behind?: boolean;
  inside?: boolean;
  over?: boolean;
  /** Follows the gaze like the eyes do. */
  onFace?: boolean;
  mirror?: boolean;
  opacity?: number;
  glow?: number;
  /** Vertical shift given by expand.ts when a piece sits on another body. */
  shift?: number;
}

export interface Body {
  d: string;
  height: number;
  /** Highest point with its head piece on. */
  top: number;
  glass?: boolean;
}

export interface Eyes {
  x: number;
  y: number;
  width: number;
  height: number;
  color: Paint;
  glow?: number;
  square?: boolean;
  shine?: boolean;
}

/** The small thing that flies around it. */
export interface Buddy {
  d: string;
  color: Paint;
  sign?: string;
}

export interface Character {
  jump: number;
  softness: number;
  floats: boolean;
}

export interface Model {
  id: ModelId;
  palettes: readonly Palette[];
  body: Body;
  eyes: Eyes;
  parts: readonly Part[];
  buddy: Buddy;
  character: Character;
}

export const MODELS: readonly Model[] = [
  {
    id: "iko",
    palettes: [
      { body: "#f1efe9", dark: "#cfccc2", light: "#ffffff", glow: "#ff6b2c" },
      { body: "#c3b3f5", dark: "#9c88e0", light: "#e6defd", glow: "#ff6b2c" },
      { body: "#3a3e49", dark: "#23262e", light: "#5a6070", glow: "#ff6b2c" },
    ],
    body: { d: "M0 0C-39 0-68 -4-68 -37C-68 -74-42 -103 0 -103C42 -103 68 -74 68 -37C68 -4 39 0 0 0Z", height: 103, top: 103 },
    eyes: { x: 17, y: -57, width: 6, height: 11, color: "auto" },
    parts: [
    ],
    buddy: { d: "M-11 0a11 11 0 1 0 22 0a11 11 0 1 0 -22 0Z", color: "glow" },
    character: { jump: 1, softness: 1, floats: false },
  },
  {
    id: "core",
    palettes: [
      { body: "#bcd9ff", dark: "#7fa6e8", light: "#ffffff", glow: "#5aa9ff" },
      { body: "#e2ccff", dark: "#a582ea", light: "#ffffff", glow: "#b06bff" },
      { body: "#ffd9c2", dark: "#e79a6c", light: "#ffffff", glow: "#ff7a3c" },
    ],
    body: { d: "M-56 -58a56 56 0 1 0 112 0a56 56 0 1 0 -112 0Z", height: 114, top: 120, glass: true },
    eyes: { x: 13, y: -60, width: 5, height: 9.5, color: "#ffffff", glow: 8 },
    parts: [
      { group: "sides", d: "M-82 -40A84 21 -12 0 1 82 -76", color: "dark", move: "wave", stroke: 4, pivot: [0, -58], amount: 0.07, behind: true },
      { group: "sides", d: "M-82 -40A84 21 -12 0 0 82 -76", color: "light", move: "wave", stroke: 4, pivot: [0, -58], amount: 0.07, over: true },
      { group: "details", d: "M-36 -58a36 36 0 1 0 72 0a36 36 0 1 0 -72 0Z", color: "glow", move: "pulse", pivot: [0, -58], amount: 0.06, inside: true, glow: 34 },
      { group: "details", d: "M-22 -66a22 18 0 1 0 44 0a22 18 0 1 0 -44 0Z", color: "#ffffff", inside: true, opacity: 0.22 },
      { group: "details", d: "M-40 -80Q-32 -98-14 -104", color: "#ffffff", stroke: 5, opacity: 0.75 },
    ],
    buddy: { d: "M-8 0a8 8 0 1 0 16 0a8 8 0 1 0 -16 0Z", color: "light" },
    character: { jump: 0.8, softness: 0.8, floats: true },
  },
  {
    id: "pixel",
    palettes: [
      { body: "#9b7bff", dark: "#6546d6", light: "#cdbdff", glow: "#4ff0c0" },
      { body: "#4fd1a5", dark: "#23906e", light: "#b8f5df", glow: "#ffd84f" },
      { body: "#ff7d9c", dark: "#c9446a", light: "#ffc9d6", glow: "#6fe3ff" },
    ],
    body: { d: "M-48 -12V-24H-60V-72H-48V-84H-36V-96H36V-84H48V-72H60V-24H48V-12Z", height: 96, top: 122 },
    eyes: { x: 24, y: -54, width: 6, height: 12, color: "#17181c", square: true },
    parts: [
      { group: "head", d: "M24 -92V-108H36V-120H48V-108H36V-92Z", color: "dark", move: "spring", pivot: [30, -94], amount: 0.4, behind: true, mirror: true },
      { group: "sides", d: "M58 -60H72V-48H84V-36H58Z", color: "dark", move: "wave", pivot: [58, -48], amount: 0.12, behind: true, mirror: true },
      { group: "details", d: "M-48 -72V-84H-36V-96H-12V-84H-36V-72ZM-60 -48V-72H-48V-48Z", color: "light", inside: true, opacity: 0.75 },
      { group: "details", d: "M36 -36H48V-24H36ZM24 -24H36V-12H24Z", color: "dark", inside: true, opacity: 0.5 },
      { group: "base", d: "M12 0V-14H36V0Z", color: "dark", behind: true, mirror: true },
      { group: "mouth", d: "M-12 -36V-30H12V-36H6V-33H-6V-36Z", color: "#17181c", onFace: true },
    ],
    buddy: { d: "M-4 -12H4V-4H12V4H4V12H-4V4H-12V-4H-4Z", color: "glow" },
    character: { jump: 1.3, softness: 0.45, floats: false },
  },
  {
    id: "terminal",
    palettes: [
      { body: "#e9e6df", dark: "#aaa598", light: "#ffffff", glow: "#5cf29b" },
      { body: "#4d7dff", dark: "#2c50bd", light: "#c4d4ff", glow: "#ffd166" },
      { body: "#ff8a5c", dark: "#c4562c", light: "#ffd8c6", glow: "#8be9ff" },
    ],
    body: { d: "M-58 -8Q-74 -8-74 -24V-90Q-74 -106-58 -106H58Q74 -106 74 -90V-24Q74 -8 58 -8Z", height: 106, top: 106 },
    eyes: { x: 20, y: -58, width: 5.5, height: 11, color: "glow", glow: 9, square: true },
    parts: [
      { group: "face", d: "M-52 -88H52Q64 -88 64 -76V-30Q64 -18 52 -18H-52Q-64 -18-64 -30V-76Q-64 -88-52 -88Z", color: "#12141a" },
      { group: "details", d: "M-61.5 -97a3.5 3.5 0 1 0 7.0 0a3.5 3.5 0 1 0 -7.0 0Z", color: "#ff6b5e" },
      { group: "details", d: "M-50.5 -97a3.5 3.5 0 1 0 7.0 0a3.5 3.5 0 1 0 -7.0 0Z", color: "#ffc04d" },
      { group: "details", d: "M-39.5 -97a3.5 3.5 0 1 0 7.0 0a3.5 3.5 0 1 0 -7.0 0Z", color: "#4fd07a" },
      { group: "base", d: "M18 -10H44V-4Q44 0 40 0H22Q18 0 18 -4Z", color: "dark", behind: true, mirror: true },
      { group: "mouth", d: "M-50 -36L-44 -31L-50 -26", color: "glow", stroke: 3 },
      { group: "mouth", d: "M-38 -26H-26", color: "glow", move: "blink", stroke: 3.4 },
    ],
    buddy: { d: "M-11 -8Q-11 -12-7 -12H7Q11 -12 11 -8V8Q11 12 7 12H-7Q-11 12-11 8Z", color: "dark", sign: "M-4 -5L2 0L-4 5" },
    character: { jump: 1, softness: 0.5, floats: false },
  },
  {
    id: "spark",
    palettes: [
      { body: "#ffc55c", dark: "#ee8b2d", light: "#fff0c9", glow: "#ff7b3a" },
      { body: "#7fd8ff", dark: "#3b8fe8", light: "#e2f7ff", glow: "#b48bff" },
      { body: "#ff9fd0", dark: "#d9559c", light: "#ffe3f2", glow: "#8f7bff" },
    ],
    body: { d: "M-18 -107Q0 -152 18 -107Q62 -126 43 -82Q88 -64 43 -46Q62 -2 18 -21Q0 24 -18 -21Q-62 -2 -43 -46Q-88 -64 -43 -82Q-62 -126 -18 -107Z", height: 128, top: 132 },
    eyes: { x: 16, y: -66, width: 6, height: 10.5, color: "#17181c", shine: true },
    parts: [
      { group: "details", d: "M-18 -107Q0 -152 18 -107Q62 -126 43 -82Q88 -64 43 -46Q62 -2 18 -21Q0 24 -18 -21Q-62 -2 -43 -46Q-88 -64 -43 -82Q-62 -126 -18 -107Z", color: "glow", move: "spin", pivot: [0, -64], amount: 0.35, behind: true, opacity: 0.8, glow: 40 },
      { group: "details", d: "M-40 -64a40 40 0 1 0 80 0a40 40 0 1 0 -80 0Z", color: "light", inside: true, opacity: 0.4 },
      { group: "mouth", d: "M-8 -47Q0 -39 8 -47", color: "#17181c", stroke: 3, onFace: true },
    ],
    buddy: { d: "M0 -14Q2 -2 14 0Q2 2 0 14Q-2 2-14 0Q-2 -2 0 -14Z", color: "light" },
    character: { jump: 1, softness: 1.2, floats: true },
  },
  {
    id: "cube",
    palettes: [
      { body: "#5fd4c4", dark: "#1f8f86", light: "#c9fff3", glow: "#ffb84d" },
      { body: "#8d9bff", dark: "#4a56c9", light: "#dfe3ff", glow: "#ff8fb0" },
      { body: "#4a4f5e", dark: "#282b35", light: "#7d8496", glow: "#ff6b2c" },
    ],
    body: { d: "M-8 -118Q0 -122 8 -118L56 -96Q64 -92 64 -83L64 -39Q64 -30 56 -26L8 -4Q0 0 -8 -4L-56 -26Q-64 -30 -64 -39L-64 -83Q-64 -92 -56 -96Z", height: 122, top: 122 },
    eyes: { x: 30, y: -46, width: 6.5, height: 11, color: "auto", shine: true },
    parts: [
      { group: "details", d: "M0 -122L66 -92L0 -61L-66 -92Z", color: "light", inside: true },
      { group: "details", d: "M0 -61L66 -92V-28L0 2Z", color: "dark", inside: true, opacity: 0.5 },
      { group: "details", d: "M0 -61V-2M0 -61L-62 -90M0 -61L62 -90", color: "#ffffff", stroke: 2, inside: true, opacity: 0.35 },
      { group: "details", d: "M0 -101L18 -92L0 -83L-18 -92Z", color: "glow", move: "pulse", pivot: [0, -92], amount: 0.12, glow: 16 },
      { group: "mouth", d: "M-8 -27L0 -23L8 -27", color: "auto", stroke: 3 },
    ],
    buddy: { d: "M-2 -12Q0 -13 2 -12L10 -8Q12 -7 12 -5L12 5Q12 7 10 8L2 12Q0 13 -2 12L-10 8Q-12 7 -12 5L-12 -5Q-12 -7 -10 -8Z", color: "glow", sign: "M0 0V12M0 0L-11 -6M0 0L11 -6" },
    character: { jump: 1.1, softness: 0.55, floats: false },
  },
  {
    id: "visor",
    palettes: [
      { body: "#f3f5f9", dark: "#b4bccb", light: "#ffffff", glow: "#5ce1ff" },
      { body: "#2f333f", dark: "#1c1f27", light: "#6a7183", glow: "#ff7a3c" },
      { body: "#ffd9e3", dark: "#e59ab0", light: "#ffffff", glow: "#ff6fa5" },
    ],
    body: { d: "M0 -14C-46 -14-68 -32-68 -62C-68 -98-40 -116 0 -116C40 -116 68 -98 68 -62C68 -32 46 -14 0 -14Z", height: 116, top: 116 },
    eyes: { x: 20, y: -62, width: 7, height: 10, color: "glow", glow: 12 },
    parts: [
      { group: "sides", d: "M60 -64a8 17 0 1 0 16 0a8 17 0 1 0 -16 0Z", color: "dark", behind: true, mirror: true },
      { group: "sides", d: "M78 -26a10 13 0 1 0 20 0a10 13 0 1 0 -20 0Z", color: "body", move: "spring", pivot: [60, -60], amount: 0.5, behind: true, mirror: true },
      { group: "base", d: "M-20 -5a20 5 0 1 0 40 0a20 5 0 1 0 -40 0Z", color: "glow", move: "pulse", pivot: [0, -5], amount: 0.2, behind: true, glow: 20 },
      { group: "face", d: "M-34 -92H34Q54 -92 54 -72V-60Q54 -38 34 -35Q0 -30-34 -35Q-54 -38-54 -60V-72Q-54 -92-34 -92Z", color: "#0f1218" },
      { group: "face", d: "M-40 -76Q-38 -85-24 -86", color: "#ffffff", stroke: 4, opacity: 0.4 },
      { group: "mouth", d: "M-7 -44Q0 -39 7 -44", color: "glow", stroke: 3, onFace: true },
    ],
    buddy: { d: "M-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0Z", color: "glow", sign: "M-4 0A4 4 0 1 0 4 0A4 4 0 1 0-4 0" },
    character: { jump: 0.8, softness: 0.7, floats: true },
  },
  {
    id: "robot",
    palettes: [
      { body: "#dfe4ec", dark: "#9aa5b8", light: "#ffffff", glow: "#ff6b2c" },
      { body: "#ffcf5c", dark: "#c99524", light: "#fff0c2", glow: "#3b82f6" },
      { body: "#4a5163", dark: "#2f3442", light: "#8791a8", glow: "#4fe0b0" },
    ],
    body: { d: "M-40 -6Q-62 -6-62 -28L-62 -76Q-62 -100-38 -100L38 -100Q62 -100 62 -76L62 -28Q62 -6 40 -6Z", height: 100, top: 124 },
    eyes: { x: 19, y: -58, width: 6.5, height: 11, color: "#7ff0e0", glow: 10, square: true },
    parts: [
      { group: "head", d: "M0 -98L0 -118", color: "dark", move: "spring", stroke: 5, pivot: [0, -98], amount: 0.8, behind: true },
      { group: "head", d: "M-7 -121a7 7 0 1 0 14 0a7 7 0 1 0 -14 0Z", color: "glow", move: "spring", pivot: [0, -98], amount: 0.8, behind: true },
      { group: "sides", d: "M60 -64L70 -64Q76 -64 76 -56L76 -40Q76 -32 70 -32L60 -32Z", color: "dark", move: "spring", pivot: [62, -48], amount: 0.4, behind: true, mirror: true },
      { group: "base", d: "M16 -8L42 -8L46 -2Q46 0 43 0L15 0Q12 0 12 -2Z", color: "dark", behind: true, mirror: true },
      { group: "face", d: "M-32 -86L32 -86Q48 -86 48 -72L48 -44Q48 -30 32 -30L-32 -30Q-48 -30-48 -44L-48 -72Q-48 -86-32 -86Z", color: "#15181f" },
      { group: "details", d: "M-37.5 -18a3.5 3.5 0 1 0 7.0 0a3.5 3.5 0 1 0 -7.0 0ZM-25.5 -18a3.5 3.5 0 1 0 7.0 0a3.5 3.5 0 1 0 -7.0 0Z", color: "glow" },
      { group: "details", d: "M14 -18L38 -18", color: "dark", stroke: 4 },
      { group: "mouth", d: "M-14 -44V-36", color: "#7ff0e0", move: "voice", stroke: 3.4, pivot: [-14, -40] },
      { group: "mouth", d: "M-7 -44V-36", color: "#7ff0e0", move: "voice", stroke: 3.4, pivot: [-7, -40] },
      { group: "mouth", d: "M0 -44V-36", color: "#7ff0e0", move: "voice", stroke: 3.4, pivot: [0, -40] },
      { group: "mouth", d: "M7 -44V-36", color: "#7ff0e0", move: "voice", stroke: 3.4, pivot: [7, -40] },
      { group: "mouth", d: "M14 -44V-36", color: "#7ff0e0", move: "voice", stroke: 3.4, pivot: [14, -40] },
    ],
    buddy: { d: "M-6 -11L6 -11L12 0L6 11L-6 11L-12 0Z", color: "#ffc94d", sign: "M-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0" },
    character: { jump: 0.7, softness: 0.35, floats: false },
  },
];

const BY_ID = new Map<string, Model>(MODELS.map((model) => [model.id, model]));

/** The model with that id; the first one for an unknown id. */
export function modelById(id: string): Model {
  return BY_ID.get(id) ?? MODELS[0]!;
}

export function isModelId(id: string): id is ModelId {
  return BY_ID.has(id);
}

/** What a companion is made of, as the file and the panel name it. */
export type Slot = "body" | "face" | "head" | "mouth" | "sides" | "base" | "details" | "buddy";

/** Models that own a piece for `slot`: some have no head piece, no mouth… */
export function modelsWith(slot: Slot): ModelId[] {
  return MODELS.filter(
    (model) => slot === "body" || slot === "face" || slot === "buddy" || model.parts.some((part) => part.group === slot),
  ).map((model) => model.id);
}
