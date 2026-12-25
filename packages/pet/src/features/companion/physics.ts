import type { Design } from "./models";

/**
 * How the companion moves: a soft body on springs, its buddy, its gaze. Pure:
 * the caller gives the time step and the pointer, `random` can be replaced,
 * and nothing here touches the DOM.
 */

export type CompanionState = "working" | "asking" | "done" | "error" | "resting";

/** Half the width a body takes, in drawing units. */
export const BODY_HALF = 60;
/** Room under the feet for the shadow. */
export const GROUND_MARGIN = 28;

interface Spring {
  v: number;
  /** Speed. */
  d: number;
}

const spring = (v: number): Spring => ({ v, d: 0 });

function pull(s: Spring, target: number, stiffness: number, damping: number, dt: number): void {
  s.d += ((target - s.v) * stiffness - s.d * damping) * dt;
  s.v += s.d * dt;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export interface Scene {
  width: number;
  ground: number;
  time: number;
  /** Seconds in the current state. */
  since: number;
  /** Time as the net lives it, faster or slower with the state, and its pace
   *  now: a change of pace never makes it jump. */
  flow: number;
  pace: number;
  state: CompanionState;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Turn of a somersault, and its speed. */
  turn: number;
  spin: number;
  squash: Spring;
  lean: Spring;
  gazeX: Spring;
  gazeY: Spring;
  eyesOpen: Spring;
  smile: Spring;
  /** How far off the ground it floats. */
  lift: number;
  buddy: { x: Spring; y: Spring; size: Spring; alarm: Spring; behind: boolean };
  pendingJump: { at: number; speed: number; spin: number } | null;
  nextHop: number;
  nextBlink: number;
  /** Seconds since it was killed; null = alive. */
  dying: number | null;
  /** Seconds since anything moved. One slow step is not rest: a spring at the
   *  end of its swing has no speed either. */
  quiet: number;
}

export interface SceneInput {
  design: Design;
  /** Moves by itself: breathing, hops, blinking, the buddy's round. */
  ambient: boolean;
  /** `prefers-reduced-motion`: no jumps, no swings, positions only. */
  still: boolean;
  /** Where it looks, in scene units; null = at its buddy. */
  pointer: { x: number; y: number } | null;
  /** Held by the pointer, at this point of the feet. */
  held: { x: number; y: number } | null;
  /** The window itself is being moved, with this horizontal speed: the body
   *  stays in place and only stretches and leans. */
  carried?: { vx: number } | null;
  /** The feet stay on the middle of the scene (the desktop window). */
  anchored?: boolean;
  random?: () => number;
}

export function createScene(width: number, height: number, state: CompanionState): Scene {
  const ground = height - GROUND_MARGIN;
  return {
    width,
    ground,
    time: 0,
    since: 0,
    flow: 0,
    pace: PACE[state],
    state,
    x: width / 2,
    y: ground,
    vx: 0,
    vy: 0,
    turn: 0,
    spin: 0,
    squash: spring(1),
    lean: spring(0),
    gazeX: spring(0),
    gazeY: spring(0),
    eyesOpen: spring(state === "resting" ? 0 : 1),
    smile: spring(0),
    lift: 0,
    buddy: { x: spring(width / 2), y: spring(ground - 150), size: spring(11), alarm: spring(0), behind: false },
    pendingJump: null,
    nextHop: 1.5,
    nextBlink: 2,
    dying: null,
    quiet: 0,
  };
}

/** The stage changed size: keep the companion where it stood. */
export function resizeScene(scene: Scene, width: number, height: number): void {
  const share = scene.width > 0 ? scene.x / scene.width : 0.5;
  const standing = scene.y >= scene.ground - 1;
  const ground = height - GROUND_MARGIN;
  const dx = share * width - scene.x;
  scene.buddy.x.v += dx;
  scene.buddy.y.v += ground - scene.ground;
  scene.x += dx;
  scene.width = width;
  scene.ground = ground;
  if (standing || scene.y > ground) scene.y = ground;
  scene.quiet = 0;
}

/** Bends the knees first, takes off a moment later. */
export function jump(scene: Scene, input: Pick<SceneInput, "design" | "still">, speed: number, spin = 0): void {
  scene.quiet = 0;
  const power = speed * input.design.character.jump;
  if (input.still || scene.y < scene.ground - 1 || power <= 0) return;
  scene.squash.d -= 5;
  scene.pendingJump = { at: scene.time + 0.11, speed: power, spin };
}

/** The agent's state changed: the companion shows it once, then lives in it. */
export function enterState(scene: Scene, input: Pick<SceneInput, "design" | "still">, state: CompanionState): void {
  scene.state = state;
  scene.since = 0;
  scene.quiet = 0;
  if (state === "asking") {
    jump(scene, input, 620);
    scene.nextHop = 1.5;
  } else if (state === "done") jump(scene, input, 820, (Math.PI * 2) / 0.72);
  else if (state === "working") jump(scene, input, 260);
  else if (!input.still) scene.squash.d -= state === "error" ? 6 : 2;
}

const PACE: Record<CompanionState, number> = { working: 1, asking: 1.5, done: 1.2, error: 0.4, resting: 0.25 };
const BREATH: Record<CompanionState, readonly [speed: number, amount: number]> = {
  working: [7, 0.022],
  asking: [5, 0.02],
  done: [3, 0.02],
  error: [2.2, 0.012],
  resting: [1.5, 0.045],
};
const POSTURE: Record<CompanionState, number> = { working: 1, asking: 1.04, done: 1.02, error: 0.66, resting: 0.74 };

/** Below this speed nothing on screen moves by a visible amount. */
const AT_REST = 0.25;

/** One small step (at most 8ms: the springs are stiff). */
function advance(scene: Scene, input: SceneInput, dt: number): void {
  const { state } = scene;
  scene.time += dt;
  scene.since += dt;
  if (scene.dying !== null) scene.dying += dt;
  scene.pace += (PACE[state] - scene.pace) * Math.min(1, dt * 3);
  scene.flow += scene.pace * dt;
  const step: Step = {
    ...input,
    dt,
    alive: input.ambient && !input.still,
    air: scene.y < scene.ground - 1,
    dragged: input.held !== null || (input.carried ?? null) !== null,
    random: input.random ?? Math.random,
  };
  takeOff(scene);
  if (input.held) follow(scene, input.held, dt);
  else fall(scene, step);
  const lifted = shapeBody(scene, step);
  hopByItself(scene, step);
  moveBuddy(scene, step);
  look(scene, step);
  face(scene, step);
  const moving = scene.pendingJump !== null || step.dragged || step.air || scene.spin !== 0;
  scene.quiet = moving || speedOf(scene, lifted / dt) > AT_REST ? 0 : scene.quiet + dt;
}

/** What one step knows besides the scene; true for all of the step. */
interface Step extends SceneInput {
  dt: number;
  /** Moves by itself now. */
  alive: boolean;
  /** Off the ground when the step began. */
  air: boolean;
  dragged: boolean;
  random: () => number;
}

function takeOff(scene: Scene): void {
  const jumping = scene.pendingJump;
  if (!jumping || scene.time < jumping.at) return;
  scene.vy = -jumping.speed;
  scene.squash.d += 6;
  scene.spin = jumping.spin;
  scene.pendingJump = null;
}

/** Held by the pointer. */
function follow(scene: Scene, held: { x: number; y: number }, dt: number): void {
  const x = clamp(held.x, 0, scene.width);
  scene.vx = (x - scene.x) / dt;
  scene.x = x;
  scene.y = Math.min(scene.ground, held.y);
  scene.vy = 0;
  scene.turn *= 0.8;
}

/** Free: gravity, the ground, the ceiling and the sides. */
function fall(scene: Scene, { anchored, carried, dt }: Step): void {
  scene.vy += 2300 * dt;
  scene.y += scene.vy * dt;
  if (anchored) {
    scene.x = scene.width / 2;
    scene.vx = carried?.vx ?? 0;
  } else {
    scene.x += scene.vx * dt;
  }
  if (scene.spin) {
    scene.turn += scene.spin * dt;
    if (Math.abs(scene.turn) >= Math.PI * 2) stopTurning(scene);
  }
  const ceiling = BODY_HALF * 1.9;
  if (scene.y < ceiling) {
    scene.y = ceiling;
    scene.vy = Math.abs(scene.vy) * 0.3;
  }
  if (scene.y >= scene.ground) land(scene, anchored === true, dt);
  if (!anchored) stayInside(scene);
}

function land(scene: Scene, anchored: boolean, dt: number): void {
  const bounces = scene.vy > 520 && Math.abs(scene.vx) > 60 && !anchored;
  if (scene.vy > 60) scene.squash.d -= Math.min(9, scene.vy / 105);
  scene.vy = bounces ? -scene.vy * 0.42 : 0;
  scene.y = scene.ground;
  if (!anchored) scene.vx *= Math.pow(0.002, dt);
  if (!bounces) stopTurning(scene);
}

function stopTurning(scene: Scene): void {
  scene.turn = 0;
  scene.spin = 0;
}

function stayInside(scene: Scene): void {
  const edge = Math.min(90, scene.width / 2);
  if (scene.x < edge) {
    scene.x = edge;
    scene.vx = Math.abs(scene.vx) * 0.6;
  } else if (scene.x > scene.width - edge) {
    scene.x = scene.width - edge;
    scene.vx = -Math.abs(scene.vx) * 0.6;
  }
}

/** Stretches in the air, slumps on an error, breathes when alive; those that
 *  float go up and down. Returns how much it rose. */
function shapeBody(scene: Scene, { design, still, alive, air, dragged, dt }: Step): number {
  const { state } = scene;
  const { softness, floats } = design.character;
  const [breathSpeed, breathAmount] = BREATH[state];
  const breath = alive ? Math.sin(scene.time * breathSpeed) * breathAmount : 0;
  const posture = dragged ? (still ? 1 : 1.22) : air ? 1 + Math.min(0.2, Math.abs(scene.vy) / 3800) : POSTURE[state] + breath;
  const low = state === "error" || state === "resting";
  const target = 1 + (posture - 1) * Math.min(1.2, softness) * (low ? 0.62 : 1);
  pull(scene.squash, target, 260, 15 / clamp(softness, 0.6, 1.3), dt);
  scene.squash.v = clamp(scene.squash.v, 0.42, 1.45);
  const height = floats && !low && !dragged ? 26 + (alive ? Math.sin(scene.time * 2.1) * 7 : 0) : 0;
  const lifted = (height - scene.lift) * Math.min(1, dt * 6);
  scene.lift += lifted;
  return lifted;
}

function hopByItself(scene: Scene, step: Step): void {
  if (!step.alive || step.dragged) return;
  scene.nextHop -= step.dt;
  if (scene.nextHop >= 0) return;
  if (scene.state === "asking") {
    jump(scene, step, 430);
    scene.nextHop = 1.7;
  } else if (scene.state === "done" && scene.since < 5) {
    jump(scene, step, 380);
    scene.nextHop = 1.1;
  } else if (scene.state === "working") {
    jump(scene, step, 170);
    scene.nextHop = 2.4 + step.random() * 2;
  } else scene.nextHop = 1;
}

interface Pull {
  x: number;
  y: number;
  size: number;
  stiffness: number;
  damping: number;
  behind?: boolean;
}

/** Where the buddy wants to be: it circles while working, calls when asking,
 *  sits on the head when done, falls on an error, lies near by at rest. */
function buddyPlace(scene: Scene, { design, alive }: Step): Pull {
  const feet = scene.y - scene.lift;
  const top = feet - design.height * scene.squash.v;
  switch (scene.state) {
    case "working": {
      const angle = alive ? scene.time * 2.5 : -2.2;
      return {
        x: scene.x + Math.cos(angle) * BODY_HALF * 1.3,
        y: top - 6 + Math.sin(angle) * BODY_HALF * 0.24 - BODY_HALF * 0.16 * Math.cos(angle),
        size: 10 + Math.sin(angle) * 2.5,
        stiffness: 210,
        damping: 22,
        behind: Math.sin(angle) < 0,
      };
    }
    case "asking":
      return {
        x: scene.x,
        y: top - 30 - (alive ? Math.abs(Math.sin(scene.time * 5)) * 12 : 0),
        size: 13 + (alive ? Math.sin(scene.time * 10) * 1.6 : 0),
        stiffness: 220,
        damping: 20,
      };
    case "done": {
      // On top of the head through the somersault too.
      const middle = (top - feet) / 2;
      return {
        x: scene.x + Math.sin(scene.turn) * (-middle + 15),
        y: feet + middle + Math.cos(scene.turn) * (middle - 15),
        size: 12,
        stiffness: 900,
        damping: 52,
      };
    }
    case "error":
      return { x: scene.x + BODY_HALF * 2.1, y: scene.ground - 12, size: 11, stiffness: 70, damping: 9 };
    case "resting":
      return { x: scene.x - BODY_HALF * 1.75, y: scene.ground - 11, size: 10, stiffness: 40, damping: 10 };
  }
}

function moveBuddy(scene: Scene, step: Step): void {
  const { buddy } = scene;
  const { dt } = step;
  const { x, y, size, stiffness, damping, behind = false } = buddyPlace(scene, step);
  // Critically damped when nothing may swing.
  const drag = step.still ? Math.max(damping, 2 * Math.sqrt(stiffness)) : damping;
  buddy.behind = behind;
  pull(buddy.x, x, stiffness, drag, dt);
  pull(buddy.y, y, stiffness, drag, dt);
  if (buddy.y.v > scene.ground - 11) {
    buddy.y.v = scene.ground - 11;
    buddy.y.d *= Math.abs(buddy.y.d) < 25 ? 0 : -0.4;
  }
  pull(buddy.size, size, 160, 16, dt);
  pull(buddy.alarm, scene.state === "error" ? 1 : 0, 60, 14, dt);
}

/** The pointer when it is near, else the buddy, else straight ahead; the body
 *  leans the same way. */
function look(scene: Scene, { design, pointer, still, dragged, dt }: Step): void {
  const { state, buddy } = scene;
  const eyes = scene.y - BODY_HALF;
  const atBuddy = design.character.buddy && (state === "working" || state === "error");
  const ahead = atBuddy ? { x: buddy.x.v, y: buddy.y.v } : { x: scene.x, y: eyes };
  const target = (state === "resting" ? null : pointer) ?? ahead;
  const dx = target.x - scene.x;
  const dy = target.y - eyes;
  const away = Math.hypot(dx, dy) || 1;
  const reach = Math.min(1, away / 110);
  pull(scene.gazeX, (dx / away) * reach, 120, 17, dt);
  pull(scene.gazeY, (dy / away) * reach, 120, 17, dt);
  const leaning = still ? 0 : dragged ? clamp(-scene.vx / 1600, -0.5, 0.5) : scene.gazeX.v * 0.1 + (state === "error" ? 0.05 : 0);
  pull(scene.lean, leaning, 120, still ? 22 : 12, dt);
}

const EYES_OPEN: Record<CompanionState, number> = { working: 1, asking: 1.18, done: 1, error: 0.72, resting: 0 };

function face(scene: Scene, { design, alive, dragged, random, dt }: Step): void {
  const resting = scene.state === "resting";
  let open = dragged && !resting ? 1.25 : EYES_OPEN[scene.state];
  if (alive && design.eyes) {
    scene.nextBlink -= dt;
    if (scene.nextBlink < -0.13) scene.nextBlink = 1.6 + random() * 3.2;
    else if (scene.nextBlink < 0 && !resting) open = 0.04;
  }
  pull(scene.eyesOpen, open, 900, 48, dt);
  pull(scene.smile, scene.state === "done" ? 1 : 0, 300, 28, dt);
}

/** The fastest of all that moves, each by how much it shows on screen. */
function speedOf(scene: Scene, rising: number): number {
  const { squash, lean, gazeX, gazeY, eyesOpen, smile, buddy } = scene;
  return Math.max(
    ...[squash, lean].map((s) => Math.abs(s.d) * 20),
    ...[gazeX, gazeY].map((s) => Math.abs(s.d) * 10),
    ...[eyesOpen, smile, buddy.alarm].map((s) => Math.abs(s.d) * 5),
    ...[buddy.x.d, buddy.y.d, buddy.size.d, scene.vx, rising].map((speed) => Math.abs(speed) * 0.4),
  );
}

const MAX_STEP = 0.008;
/** After a pause (hidden window) the scene goes on from where it was. */
const MAX_JUMP = 0.12;

export function stepScene(scene: Scene, input: SceneInput, seconds: number): void {
  const total = Math.min(MAX_JUMP, seconds);
  if (!(total > 0)) return;
  const steps = Math.max(1, Math.ceil(total / MAX_STEP));
  for (let i = 0; i < steps; i++) advance(scene, input, total / steps);
}

/** How long it takes to go out: it shrinks to a point, the point fades. */
export const DEATH = 1;

/** Milliseconds until the next picture is worth drawing; 0 = none is, until
 *  something changes. */
export function nextFrameIn(scene: Scene, ambient: boolean, still: boolean): number {
  if (scene.dying !== null) return scene.dying < DEATH ? 16 : 0;
  if (!ambient || still) return scene.quiet < 0.3 ? 16 : 0;
  // Leaps are fast; breathing and the buddy's round are fine at half the rate.
  if (scene.y < scene.ground - 1 || scene.pendingJump) return 16;
  return scene.state === "resting" && scene.since > 2 ? 100 : 33;
}
