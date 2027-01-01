// @vitest-environment node
import { describe, expect, it } from "vitest";
import { companionId, DEFAULT_COMPANION, designOf, MODEL_IDS, TINT_IDS } from "@thock/pet/features/companion/models";
import { NET, signalAt } from "@thock/pet/features/companion/net";
import { shadeBall, shadeBody, type Picture } from "@thock/pet/features/companion/shading";
import { cardSide, stageOf } from "@thock/pet/features/companion/overlay-layout";
import {
  createScene,
  DEATH,
  enterState,
  nextFrameIn,
  resizeScene,
  stepScene,
  type CompanionState,
  type Scene,
  type SceneInput,
} from "@thock/pet/features/companion/physics";

const STATES: CompanionState[] = ["working", "asking", "done", "error", "resting"];

function input(over: Partial<SceneInput> = {}): SceneInput {
  return { design: designOf(DEFAULT_COMPANION), ambient: true, still: false, pointer: null, held: null, random: () => 0.5, ...over };
}
function run(scene: Scene, over: SceneInput, seconds: number, each?: () => void) {
  for (let time = 0; time < seconds; time += 0.016) {
    stepScene(scene, over, 0.016);
    each?.();
  }
}

describe("the catalogue", () => {
  it("has every companion in every colour, and the default for an unknown id", () => {
    for (const model of MODEL_IDS) {
      for (const tint of TINT_IDS) {
        const design = designOf(companionId(model, tint));
        expect(design).toMatchObject({ model, tint });
        expect(designOf(design.id)).toBe(design);
      }
    }
    // A companion made with the old editor.
    expect(designOf("c-my2x7cli-vua4pl").id).toBe(DEFAULT_COMPANION);
  });
});

describe("the light on a body", () => {
  const alphaAt = ({ data, width }: Picture, x: number, y: number) => data[(Math.round(y) * width + Math.round(x)) * 4 + 3]!;
  const brightness = ({ data, width }: Picture, x: number, y: number) => {
    const at = (Math.round(y) * width + Math.round(x)) * 4;
    return data[at]! + data[at + 1]! + data[at + 2]!;
  };

  it("fills the body, leaves the corners empty and draws a soft outline", () => {
    for (const model of ["kitsubi", "visor"] as const) {
      const body = shadeBody(designOf(companionId(model, "white")), 1);
      expect(alphaAt(body, body.width / 2, body.height / 2)).toBeGreaterThan(230);
      for (const x of [0, body.width - 1]) for (const y of [0, body.height - 1]) expect(alphaAt(body, x, y)).toBe(0);
      const soft = new Set(body.data.filter((_, i) => i % 4 === 3));
      expect(soft.size).toBeGreaterThan(20);
    }
  });

  it("comes from above on the left", () => {
    const body = shadeBody(designOf("kitsubi-white"), 1);
    const { width, height } = body;
    expect(brightness(body, width * 0.25, height * 0.3)).toBeGreaterThan(brightness(body, width * 0.8, height * 0.85));
    const ball = shadeBall("#ff6a24", 2);
    expect(brightness(ball, ball.width * 0.33, ball.height * 0.3)).toBeGreaterThan(brightness(ball, ball.width * 0.7, ball.height * 0.75));
  });
});

describe("the net", () => {
  it("is all one piece, and signals only travel along its links, without a jump", () => {
    const tied = new Set(NET.links.flatMap(([a, b]) => [`${a} ${b}`, `${b} ${a}`]));
    const reached = new Set([0]);
    for (const at of reached) for (const [a, b] of NET.links) if (a === at || b === at) reached.add(a === at ? b : a);
    expect(reached.size).toBe(NET.points.length);
    for (const round of NET.rounds) {
      round.forEach((from, i) => expect(tied.has(`${from} ${round[(i + 1) % round.length]}`)).toBe(true));
      for (const flow of [0, 3.3, 1e5]) {
        const { from, to, share } = signalAt(round, flow, 7.3);
        expect(tied.has(`${from} ${to}`)).toBe(true);
        expect(share >= 0 && share < 1).toBe(true);
      }
    }
  });

  it("changes pace with the state, never its place", () => {
    const over = input();
    const scene = createScene(400, 340, "working");
    run(scene, over, 60);
    const before = scene.flow;
    enterState(scene, over, "resting");
    stepScene(scene, over, 0.016);
    expect(scene.flow - before).toBeGreaterThan(0);
    expect(scene.flow - before).toBeLessThan(0.02);
    run(scene, over, 5);
    expect(scene.pace).toBeCloseTo(0.25, 2);
  });
});

describe("movement", () => {
  it("comes to rest in every state when it does not move by itself", () => {
    for (const model of MODEL_IDS) {
      for (const state of STATES) {
        const over = input({ design: designOf(companionId(model, "orange")), ambient: false });
        const scene = createScene(400, 340, "resting");
        enterState(scene, over, state);
        expect(nextFrameIn(scene, false, false)).toBe(16);
        run(scene, over, 20);
        expect(`${model} ${state} ${nextFrameIn(scene, false, false)}`).toBe(`${model} ${state} 0`);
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

describe("a killed companion", () => {
  it("asks for pictures until it has gone out, then for none", () => {
    for (const state of STATES) {
      const scene = createScene(280, 380, state);
      run(scene, input(), 0.5);
      scene.dying = 0;
      expect(nextFrameIn(scene, true, false)).toBe(16);
      run(scene, input(), DEATH + 0.1);
      expect(nextFrameIn(scene, true, false)).toBe(0);
      expect(nextFrameIn(scene, false, true)).toBe(0);
    }
  });
});
