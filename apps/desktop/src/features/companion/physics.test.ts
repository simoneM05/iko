// @vitest-environment node
import { describe, expect, it } from "vitest";
import { expandCompanion } from "@thock/pet/features/companion/expand";
import { companionOf, withPiece } from "@thock/pet/features/companion/format";
import { modelById, MODELS } from "@thock/pet/features/companion/models";
import { cardSide, stageOf } from "@thock/pet/features/companion/overlay-layout";
import {
  createScene,
  enterState,
  nextFrameIn,
  resizeScene,
  stepScene,
  type CompanionState,
  type Scene,
  type SceneInput,
} from "@thock/pet/features/companion/physics";

const STATES: CompanionState[] = ["working", "asking", "done", "error", "resting"];
const designOf = (id: string) => expandCompanion(companionOf(modelById(id), ""));

function input(over: Partial<SceneInput> = {}): SceneInput {
  return { design: designOf("core"), ambient: true, still: false, pointer: null, held: null, random: () => 0.5, ...over };
}
function run(scene: Scene, over: SceneInput, seconds: number, each?: () => void) {
  for (let time = 0; time < seconds; time += 0.016) {
    stepScene(scene, over, 0.016);
    each?.();
  }
}

describe("putting pieces together", () => {
  it("leaves a model's own pieces where they were drawn", () => {
    for (const model of MODELS) {
      const design = expandCompanion(companionOf(model, ""));
      expect(design.parts).toHaveLength(model.parts.length);
      for (const part of design.parts) expect(Math.abs(part.shift ?? 0)).toBe(0);
      expect(design.eyes).toMatchObject({ x: model.eyes.x, y: model.eyes.y });
    }
  });

  it("moves pieces with the body they stand on, and keeps the feet on the ground", () => {
    const tall = withPiece(withPiece(companionOf(modelById("cube"), ""), "head", "robot"), "base", "robot");
    const { parts } = expandCompanion(tall);
    const raised = modelById("robot").body.height - modelById("cube").body.height;
    expect(parts.filter((part) => part.group === "head").map((part) => part.shift)).toEqual([raised, raised]);
    expect(parts.filter((part) => part.group === "base").every((part) => part.shift === 0)).toBe(true);
  });

  it("draws eyes that can be read on the body they are on", () => {
    // Light eyes made for a screen, on a body without one.
    expect(expandCompanion(withPiece(companionOf(modelById("terminal"), ""), "face", "iko")).eyes.color).toBe("auto");
    expect(expandCompanion(withPiece(companionOf(modelById("core"), ""), "face", "iko")).eyes.color).toBe("#ffffff");
    expect(expandCompanion(withPiece(companionOf(modelById("iko"), ""), "face", "visor")).eyes.color).toBe("glow");
  });
});

describe("movement", () => {
  it("comes to rest in every state when it does not move by itself", () => {
    for (const model of MODELS) {
      for (const state of STATES) {
        const over = input({ design: designOf(model.id), ambient: false });
        const scene = createScene(400, 340, "resting");
        enterState(scene, over, state);
        expect(nextFrameIn(scene, false, false)).toBe(16);
        run(scene, over, 20);
        expect(`${model.id} ${state} ${nextFrameIn(scene, false, false)}`).toBe(`${model.id} ${state} 0`);
        expect(scene.y).toBe(scene.ground);
        expect(scene.turn).toBe(0);
      }
    }
  });

  it("never leaves the ground with reduced motion, and still stops", () => {
    for (const state of STATES) {
      const over = input({ still: true });
      const scene = createScene(400, 340, "working");
      enterState(scene, over, state);
      run(scene, over, 10, () => expect(scene.y).toBe(scene.ground));
      expect(nextFrameIn(scene, true, true)).toBe(0);
    }
  });

  it("asks for few frames when it sleeps", () => {
    const over = input();
    const scene = createScene(400, 340, "resting");
    run(scene, over, 3);
    expect(nextFrameIn(scene, true, false)).toBe(100);
    enterState(scene, over, "asking");
    expect(nextFrameIn(scene, true, false)).toBe(16);
  });

  it("stays on the stage when it is thrown or dragged out of it", () => {
    const over = input();
    const scene = createScene(400, 340, "working");
    run(scene, { ...over, held: { x: 5000, y: 5000 } }, 0.2);
    expect(scene.x).toBe(400);
    expect(scene.y).toBe(scene.ground);
    scene.vx = 1500;
    scene.vy = -1500;
    run(scene, over, 5);
    expect(scene.x).toBeGreaterThanOrEqual(0);
    expect(scene.x).toBeLessThanOrEqual(400);
    expect(scene.y).toBeLessThanOrEqual(scene.ground);
  });

  it("keeps its feet in the middle of its own window, whatever pushes it", () => {
    const scene = createScene(280, 380, "asking");
    run(scene, input({ anchored: true, carried: { vx: 900 } }), 1, () => expect(scene.x).toBe(140));
    expect(Math.abs(scene.lean.v)).toBeGreaterThan(0.05);
  });

  it("goes on from where it was after a pause, and ignores a step of no time", () => {
    const scene = createScene(400, 340, "working");
    stepScene(scene, input(), 3600);
    expect(scene.time).toBeLessThan(0.2);
    const { time } = scene;
    stepScene(scene, input(), 0);
    stepScene(scene, input(), Number.NaN);
    expect(scene.time).toBe(time);
  });

  it("keeps its place when the stage changes size", () => {
    const scene = createScene(400, 340, "working");
    resizeScene(scene, 800, 500);
    expect(scene.x).toBe(400);
    expect(scene.y).toBe(scene.ground);
  });
});

describe("the window on the desktop", () => {
  it("puts the card where there is room", () => {
    const stage = stageOf("medium");
    expect(cardSide({ left: 1500, right: 420 }, stage)).toBe("right");
    expect(cardSide({ left: 1500, right: 200 }, stage)).toBe("left");
    expect(cardSide({ left: 100, right: 200 }, stage)).toBe("right");
  });

  it("puts it above where the system does not tell the place", () => {
    expect(cardSide(null, stageOf("small"))).toBe("above");
  });

  it("grows with the size that was chosen", () => {
    const [small, medium, large] = (["small", "medium", "large"] as const).map((size) => stageOf(size).canvas.height);
    expect(small).toBeLessThan(medium!);
    expect(medium).toBeLessThan(large!);
  });
});
