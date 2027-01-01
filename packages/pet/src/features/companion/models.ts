/**
 * The companions the app ships with. Units: the feet stand at (0, 0), y grows
 * downwards, a body is about 110 tall. How each one looks is in shading.ts
 * (the solid parts, worked out pixel by pixel), net.ts (the net) and
 * painter.ts (what moves).
 */

export const MODEL_IDS = ["net", "kitsubi", "visor"] as const;
export type ModelId = (typeof MODEL_IDS)[number];

export const TINT_IDS = ["orange", "blue", "violet", "white"] as const;
export type TintId = (typeof TINT_IDS)[number];

export interface Palette {
  body: string;
  dark: string;
  light: string;
  glow: string;
}

export interface Eyes {
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  glow: number;
}

export interface Character {
  jump: number;
  softness: number;
  floats: boolean;
  /** A little ball keeps it company and shows what the agent is doing. */
  buddy: boolean;
}

/** Half axes and squareness of a body, above and below its widest line. */
export interface Solid {
  /** Height of the widest line over the feet. */
  y: number;
  halfWidth: number;
  above: number;
  below: number;
  roundAbove: number;
  roundBelow: number;
}

interface Body {
  solid: Solid;
  /** The net has no face: it turns towards what it looks at. */
  eyes: Eyes | null;
  character: Character;
}

interface Model extends Body {
  tints: Record<TintId, Palette>;
}

/** One companion in one colour: all that the painter and the physics need. */
export interface Design extends Body {
  id: string;
  model: ModelId;
  tint: TintId;
  palette: Palette;
  height: number;
}

const INK = "#1b1a1f";

const MODELS: Record<ModelId, Model> = {
  net: {
    solid: { y: 58, halfWidth: 56, above: 56, below: 56, roundAbove: 2, roundBelow: 2 },
    eyes: null,
    character: { jump: 0.5, softness: 0.6, floats: true, buddy: false },
    tints: {
      orange: { body: "#ff8a4a", dark: "#4a1608", light: "#ffe3cf", glow: "#ff6a24" },
      blue: { body: "#4f9dff", dark: "#0a1f4d", light: "#d6eaff", glow: "#2f86ff" },
      violet: { body: "#a47bff", dark: "#24104f", light: "#eadfff", glow: "#8a50ff" },
      white: { body: "#8e9bb3", dark: "#161a22", light: "#f4f7ff", glow: "#7f90b0" },
    },
  },
  kitsubi: {
    solid: { y: 45, halfWidth: 64, above: 58, below: 45, roundAbove: 2.1, roundBelow: 3 },
    eyes: { x: 17, y: -58, width: 5.6, height: 11, color: INK, glow: 0 },
    character: { jump: 1, softness: 1, floats: false, buddy: true },
    tints: {
      orange: { body: "#ff8145", dark: "#a83a10", light: "#ffd9c0", glow: "#ffb52e" },
      blue: { body: "#5a9dfb", dark: "#1f4fa8", light: "#d5e7ff", glow: "#ff7a3c" },
      violet: { body: "#a68af5", dark: "#5a3bb5", light: "#ebe2ff", glow: "#ff7a3c" },
      white: { body: "#efece5", dark: "#a49d90", light: "#ffffff", glow: "#ff6b2c" },
    },
  },
  visor: {
    solid: { y: 62, halfWidth: 66, above: 54, below: 48, roundAbove: 2.3, roundBelow: 2.3 },
    eyes: { x: 19, y: -64, width: 5.6, height: 9.5, color: "glow", glow: 10 },
    character: { jump: 0.8, softness: 0.6, floats: true, buddy: true },
    tints: {
      orange: { body: "#eceae7", dark: "#8f8a86", light: "#ffffff", glow: "#ff8a45" },
      blue: { body: "#e8ecf2", dark: "#838c9b", light: "#ffffff", glow: "#5cc4ff" },
      violet: { body: "#ebe8f2", dark: "#8b849d", light: "#ffffff", glow: "#b592ff" },
      white: { body: "#3a3e48", dark: "#15171c", light: "#9aa2b2", glow: "#ffffff" },
    },
  },
};

export const DEFAULT_COMPANION = "net-orange";

export const companionId = (model: ModelId, tint: TintId): string => `${model}-${tint}`;

const designs = new Map<string, Design>();
for (const model of MODEL_IDS) {
  for (const tint of TINT_IDS) {
    const { solid, eyes, character, tints } = MODELS[model];
    const palette = tints[tint];
    const id = companionId(model, tint);
    designs.set(id, {
      id,
      model,
      tint,
      palette,
      solid,
      eyes: eyes && { ...eyes, color: eyes.color === "glow" ? palette.glow : eyes.color },
      character,
      height: solid.y + solid.above,
    });
  }
}

/** The companion with that id, always the same object; the default for an id
 *  this version does not know. */
export function designOf(id: string): Design {
  return designs.get(id) ?? designs.get(DEFAULT_COMPANION)!;
}
