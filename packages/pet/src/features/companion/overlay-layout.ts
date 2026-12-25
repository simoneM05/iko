import type { CompanionPlace, CompanionSettings } from "@thock/ipc";

/** Measures of the companion's window. The window itself is made by
 *  companion_overlay.rs with the same numbers (`window_size`). */

const SCALE: Record<CompanionSettings["size"], number> = { small: 0.72, medium: 1, large: 1.25 };

/** Drawing units of the canvas: room for a jump above and a swing aside. */
const SCENE_WIDTH = 280;
const SCENE_HEIGHT = 380;
/** Half the room the body and its sides take. */
const HALF_BODY = 108;
/** `max-w` of the card (CompanionCard.tsx). */
const CARD_WIDTH = 300;
const CARD_GAP = 12;

export interface OverlayStage {
  scale: number;
  canvas: { width: number; height: number };
  /** From the middle of the window to the near edge of the card. */
  cardOffset: number;
}

export function stageOf(size: CompanionSettings["size"]): OverlayStage {
  const scale = SCALE[size] ?? 1;
  return {
    scale,
    canvas: { width: SCENE_WIDTH * scale, height: SCENE_HEIGHT * scale },
    cardOffset: HALF_BODY * scale,
  };
}

export type CardSide = "left" | "right" | "above";

/** Right when it fits, else the roomier side. Where the system does not tell
 *  the place (Wayland) the card goes above: a side could be off screen. */
export function cardSide(place: CompanionPlace | null, stage: OverlayStage): CardSide {
  if (!place) return "above";
  const wanted = stage.cardOffset + CARD_WIDTH + CARD_GAP;
  if (place.right >= wanted) return "right";
  return place.left > place.right ? "left" : "right";
}
