import type { Companion, PieceSlot } from "./format";
import {
  modelById,
  type Body,
  type Buddy,
  type Character,
  type Eyes,
  type Palette,
  type Part,
  type PartGroup,
} from "./models";

/** Everything the painter and the physics need, worked out once per edit. */
export interface Design {
  width: number;
  height: number;
  /** Size of the eyes. */
  eyeScale: number;
  palette: Palette;
  body: Body;
  eyes: Eyes;
  parts: readonly Part[];
  buddy: Buddy;
  character: Character;
}

/** Drawing order inside a layer. */
const ORDER: readonly PartGroup[] = ["sides", "head", "details", "base", "face", "mouth"];

/**
 * Puts the pieces of several models on one body. Bodies have different
 * heights, so each piece is shifted: what stands on the ground stays there,
 * the mouth follows the eyes, the rest follows the top of the body.
 */
export function expandCompanion(companion: Companion): Design {
  const body = modelById(companion.shape.body);
  const face = modelById(companion.face.type);
  const homeY = Math.round(face.eyes.y + face.body.height - body.body.height);
  const eyesY = companion.face.position === undefined ? homeY : -companion.face.position;

  const take = (slot: PieceSlot): Part[] => {
    const name = companion.parts[slot];
    if (name === "none") return [];
    const from = modelById(name);
    const shift = slot === "base"
      ? 0
      : slot === "mouth"
        ? eyesY - from.eyes.y
        : from.body.height - body.body.height;
    return from.parts.filter((part) => part.group === slot).map((part) => ({ ...part, shift: Math.round(shift) }));
  };
  const screen = face.parts
    .filter((part) => part.group === "face")
    .map((part) => ({ ...part, shift: Math.round(eyesY - face.eyes.y) }));

  // Eyes made for a screen or for one body would vanish on another.
  const eyeColor = screen.length > 0 ? face.eyes.color : body.body.glass ? "#ffffff" : "auto";
  const mouthColor = screen.length > 0 || body.body.glass ? eyeColor : "auto";

  const parts = [
    ...take("sides"),
    ...take("head"),
    ...take("details"),
    ...take("base"),
    ...screen,
    ...take("mouth").map((part) => ({ ...part, color: mouthColor })),
  ];
  parts.sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group));

  return {
    width: companion.shape.width,
    height: companion.shape.height,
    eyeScale: companion.face.eyes,
    palette: companion.colors,
    body: body.body,
    eyes: { ...face.eyes, x: companion.face.spacing ?? face.eyes.x, y: eyesY, color: eyeColor },
    parts,
    buddy: modelById(companion.parts.buddy).buddy,
    character: companion.character,
  };
}

/** How tall it stands, head piece included. */
export function designTop(design: Design): number {
  return design.body.top * design.height;
}
