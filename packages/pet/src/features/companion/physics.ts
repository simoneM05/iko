import { designTop, type Design } from "./expand";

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
  sway: Spring;
  /** How far off the ground it floats. */
  lift: number;
  buddy: { x: Spring; y: Spring; size: Spring; alarm: Spring; behind: boolean };
  pendingJump: { at: number; speed: number; spin: number } | null;
  nextHop: number;
  nextBlink: number;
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
    sway: spring(0),
    lift: 0,
    buddy: { x: spring(width / 2), y: spring(ground - 150), size: spring(11), alarm: spring(0), behind: false },
    pendingJump: null,
    nextHop: 1.5,
    nextBlink: 2,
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
  const { design, ambient, still, held } = input;
  const { character } = design;
  const random = input.random ?? Math.random;
  const { state } = scene;
  const alive = ambient && !still;
  scene.time += dt;
  scene.since += dt;
  const air = scene.y < scene.ground - 1;
  const dragged = held !== null || (input.carried ?? null) !== null;

  if (scene.pendingJump && scene.time >= scene.pendingJump.at) {
    scene.vy = -scene.pendingJump.speed;
    scene.squash.d += 6;
    scene.spin = scene.pendingJump.spin;
    scene.pendingJump = null;
  }
  if (held) {
    const x = clamp(held.x, 0, scene.width);
    const y = Math.min(scene.ground, held.y);
    scene.vx = (x - scene.x) / dt;
    scene.x = x;
    scene.y = y;
    scene.vy = 0;
    scene.turn *= 0.8;
  } else {
    scene.vy += 2300 * dt;
    scene.y += scene.vy * dt;
    if (input.anchored) {
      scene.x = scene.width / 2;
      scene.vx = input.carried?.vx ?? 0;
    } else {
      scene.x += scene.vx * dt;
    }
    if (scene.spin) {
      scene.turn += scene.spin * dt;
      if (Math.abs(scene.turn) >= Math.PI * 2) {
        scene.turn = 0;
        scene.spin = 0;
      }
    }
    const ceiling = BODY_HALF * 1.9;
    if (scene.y < ceiling) {
      scene.y = ceiling;
      scene.vy = Math.abs(scene.vy) * 0.3;
    }
    if (scene.y >= scene.ground) {
      if (scene.vy > 60) {
        scene.squash.d -= Math.min(9, scene.vy / 105);
        scene.vy = scene.vy > 520 && Math.abs(scene.vx) > 60 && !input.anchored ? -scene.vy * 0.42 : 0;
      } else scene.vy = 0;
      scene.y = scene.ground;
      if (!input.anchored) scene.vx *= Math.pow(0.002, dt);
      if (!scene.vy) {
        scene.turn = 0;
        scene.spin = 0;
      }
    }
    if (!input.anchored) {
      const edge = Math.min(90, scene.width / 2);
      if (scene.x < edge) {
        scene.x = edge;
        scene.vx = Math.abs(scene.vx) * 0.6;
      } else if (scene.x > scene.width - edge) {
        scene.x = scene.width - edge;
        scene.vx = -Math.abs(scene.vx) * 0.6;
      }
    }
  }

  // Body: stretches in the air, slumps on an error, breathes when alive.
  const [breathSpeed, breathAmount] = BREATH[state];
  const breath = alive ? Math.sin(scene.time * breathSpeed) * breathAmount : 0;
  const posture = dragged ? (still ? 1 : 1.22) : air ? 1 + Math.min(0.2, Math.abs(scene.vy) / 3800) : POSTURE[state] + breath;
  const low = state === "error" || state === "resting";
  pull(
    scene.squash,
    1 + (posture - 1) * Math.min(1.2, character.softness) * (low ? 0.62 : 1),
    260,
    15 / clamp(character.softness, 0.6, 1.3),
    dt,
  );
  scene.squash.v = clamp(scene.squash.v, 0.42, 1.45);
  const height = character.floats && !low && !dragged ? 26 + (alive ? Math.sin(scene.time * 2.1) * 7 : 0) : 0;
  const lifted = (height - scene.lift) * Math.min(1, dt * 6);
  scene.lift += lifted;
  pull(
    scene.sway,
    still ? 0 : clamp(-scene.vx / 1500 - scene.vy / 3200 - scene.squash.d * 0.035, -0.6, 0.6),
    170,
    9,
    dt,
  );

  if (alive && !dragged) {
    scene.nextHop -= dt;
    if (scene.nextHop < 0) {
      if (state === "asking") {
        jump(scene, input, 430);
        scene.nextHop = 1.7;
      } else if (state === "done" && scene.since < 5) {
        jump(scene, input, 380);
        scene.nextHop = 1.1;
      } else if (state === "working") {
        jump(scene, input, 170);
        scene.nextHop = 2.4 + random() * 2;
      } else scene.nextHop = 1;
    }
  }

  // Buddy: circles while working, calls when asking, falls on an error.
  const { buddy } = scene;
  const top = scene.y - scene.lift - designTop(design) * scene.squash.v;
  let tx = scene.x;
  let ty = top;
  let stiffness = 90;
  let damping = 13;
  let size = 11;
  buddy.behind = false;
  if (state === "working") {
    const angle = alive ? scene.time * 2.5 : -2.2;
    tx += Math.cos(angle) * BODY_HALF * 1.3;
    ty = top - 6 + Math.sin(angle) * BODY_HALF * 0.24 - BODY_HALF * 0.16 * Math.cos(angle);
    buddy.behind = Math.sin(angle) < 0;
    size = 10 + Math.sin(angle) * 2.5;
    stiffness = 210;
    damping = 22;
  } else if (state === "asking") {
    ty = top - 30 - (alive ? Math.abs(Math.sin(scene.time * 5)) * 12 : 0);
    size = 13 + (alive ? Math.sin(scene.time * 10) * 1.6 : 0);
    stiffness = 220;
    damping = 20;
  } else if (state === "done") {
    // Sits on top of the head, through the somersault too.
    const middle = (top - scene.y + scene.lift) / 2;
    tx += Math.sin(scene.turn) * (-middle + 15);
    ty = scene.y - scene.lift + middle + Math.cos(scene.turn) * (middle - 15);
    size = 12;
    stiffness = 900;
    damping = 52;
  } else if (state === "error") {
    tx += BODY_HALF * 2.1;
    ty = scene.ground - 12;
    stiffness = 70;
    damping = 9;
  } else {
    tx -= BODY_HALF * 1.75;
    ty = scene.ground - 11;
    size = 10;
    stiffness = 40;
    damping = 10;
  }
  if (still) {
    // Critically damped: it goes there without swinging.
    damping = Math.max(damping, 2 * Math.sqrt(stiffness));
  }
  pull(buddy.x, tx, stiffness, damping, dt);
  pull(buddy.y, ty, stiffness, damping, dt);
  if (buddy.y.v > scene.ground - 11) {
    buddy.y.v = scene.ground - 11;
    buddy.y.d *= Math.abs(buddy.y.d) < 25 ? 0 : -0.4;
  }
  pull(buddy.size, size, 160, 16, dt);
  pull(buddy.alarm, state === "error" ? 1 : 0, 60, 14, dt);

  // Gaze: the pointer when it is near, else the buddy, else straight ahead.
  const pointer = state === "resting" ? null : input.pointer;
  const atBuddy = state === "working" || state === "error";
  const lookX = pointer ? pointer.x : atBuddy ? buddy.x.v : scene.x;
  const lookY = pointer ? pointer.y : atBuddy ? buddy.y.v : scene.y - BODY_HALF;
  const dx = lookX - scene.x;
  const dy = lookY - (scene.y - BODY_HALF);
  const away = Math.hypot(dx, dy) || 1;
  const reach = Math.min(1, away / 110);
  pull(scene.gazeX, (dx / away) * reach, 120, 17, dt);
  pull(scene.gazeY, (dy / away) * reach, 120, 17, dt);
  const leaning = still ? 0 : dragged ? clamp(-scene.vx / 1600, -0.5, 0.5) : scene.gazeX.v * 0.1 + (state === "error" ? 0.05 : 0);
  pull(scene.lean, leaning, 120, still ? 22 : 12, dt);

  let open = state === "resting" ? 0 : dragged ? 1.25 : state === "asking" ? 1.18 : state === "error" ? 0.62 : 1;
  if (alive) {
    scene.nextBlink -= dt;
    if (scene.nextBlink < -0.13) scene.nextBlink = 1.6 + random() * 3.2;
    else if (scene.nextBlink < 0 && state !== "resting") open = 0.04;
  }
  pull(scene.eyesOpen, open, 900, 48, dt);
  pull(scene.smile, state === "done" ? 1 : 0, 300, 28, dt);

  const speed =
    scene.pendingJump || dragged || air || scene.spin
      ? 1
      : Math.max(
          Math.abs(scene.squash.d) * 20,
          Math.abs(scene.lean.d) * 20,
          Math.abs(scene.sway.d) * 20,
          Math.abs(scene.gazeX.d) * 10,
          Math.abs(scene.gazeY.d) * 10,
          Math.abs(scene.eyesOpen.d) * 5,
          Math.abs(scene.smile.d) * 5,
          Math.abs(buddy.alarm.d) * 5,
          Math.abs(buddy.x.d) * 0.4,
          Math.abs(buddy.y.d) * 0.4,
          Math.abs(buddy.size.d) * 0.4,
          Math.abs(scene.vx) * 0.4,
          Math.abs(lifted / dt) * 0.4,
        );
  scene.quiet = speed > AT_REST ? 0 : scene.quiet + dt;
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

/** Milliseconds until the next picture is worth drawing; 0 = none is, until
 *  something changes. */
export function nextFrameIn(scene: Scene, ambient: boolean, still: boolean): number {
  if (!ambient || still) return scene.quiet < 0.3 ? 16 : 0;
  // Leaps are fast; breathing and the buddy's round are fine at half the rate.
  if (scene.y < scene.ground - 1 || scene.pendingJump) return 16;
  return scene.state === "resting" && scene.since > 2 ? 100 : 33;
}
