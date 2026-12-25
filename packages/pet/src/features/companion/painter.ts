import type { Design } from "./models";
import { NET, signalAt } from "./net";
import { DEATH, type CompanionState, type Scene } from "./physics";
import { BALL, blend, clamp01, rgbOf, shadeBall, shadeBody, type Picture } from "./shading";

/** Draws a companion on a 2D canvas: the shaded pictures of its body, and over
 *  them what moves. No state of its own but a bounded cache of pictures. */

interface Pose {
  gazeX: number;
  gazeY: number;
  eyesOpen: number;
  smile: number;
  /** 0 to 1: something went wrong, its light turns red. */
  alarm: number;
  state: CompanionState;
  /** Seconds, 0 = nothing moves by itself. */
  time: number;
  /** The same at the pace of the state. */
  flow: number;
  /** Device pixels per unit. */
  pixels: number;
}

const AT_EASE: Pose = { gazeX: 0, gazeY: 0, eyesOpen: 1, smile: 0, alarm: 0, state: "working", time: 0, flow: 0, pixels: 1 };
const RED = "#f0424a";

const MAX_PICTURES = 40;
const pictures = new Map<string, HTMLCanvasElement>();

/** A shaded picture, made the first time it is needed. */
function pictureOf(key: string, make: () => Picture): HTMLCanvasElement | null {
  const known = pictures.get(key);
  if (known) return known;
  const picture = make();
  const canvas = document.createElement("canvas");
  canvas.width = picture.width;
  canvas.height = picture.height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const image = context.createImageData(picture.width, picture.height);
  image.data.set(picture.data);
  context.putImageData(image, 0, 0);
  if (pictures.size >= MAX_PICTURES) pictures.delete(pictures.keys().next().value!);
  pictures.set(key, canvas);
  return canvas;
}

const rgba = (hex: string, alpha: number) =>
  `rgba(${rgbOf(hex).map((v) => Math.round(v * 255)).join(",")},${alpha})`;

function disc(x: CanvasRenderingContext2D, cx: number, cy: number, radius: number, color: string): void {
  x.fillStyle = color;
  x.beginPath();
  x.arc(cx, cy, radius, 0, Math.PI * 2);
  x.fill();
}

function ring(x: CanvasRenderingContext2D, radius: number, width: number, color: string): void {
  x.strokeStyle = color;
  x.lineWidth = width;
  x.beginPath();
  x.arc(0, 0, radius, 0, Math.PI * 2);
  x.stroke();
}

/** A round light that fades to nothing. */
function lightAt(x: CanvasRenderingContext2D, cx: number, cy: number, radius: number, color: string, alpha: number): void {
  if (alpha <= 0.004) return;
  const fade = x.createRadialGradient(cx, cy, 0, cx, cy, radius);
  fade.addColorStop(0, rgba(color, alpha));
  fade.addColorStop(0.35, rgba(color, alpha * 0.62));
  fade.addColorStop(0.7, rgba(color, alpha * 0.16));
  fade.addColorStop(1, rgba(color, 0));
  x.fillStyle = fade;
  x.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
}

/** A point of the net on the canvas. */
interface Knot {
  x: number;
  y: number;
  /** 0 at the back of the sphere, 1 at the front. */
  front: number;
}

/** The net turned towards what it looks at, in perspective. */
function turnNet(pose: Pose, radius: number): Knot[] {
  const yaw = pose.flow * 0.32 + pose.gazeX * 0.55;
  const tilt = 0.32 - pose.gazeY * 0.4;
  const [cosY, sinY, cosT, sinT] = [Math.cos(yaw), Math.sin(yaw), Math.cos(tilt), Math.sin(tilt)];
  return NET.points.map(([px, py, pz]) => {
    const side = px * cosY + pz * sinY;
    const deep = pz * cosY - px * sinY;
    const z = py * sinT + deep * cosT;
    const size = (radius * 0.94 * 4.4) / (4.4 - z);
    return { x: side * size, y: (py * cosT - deep * sinT) * size, front: clamp01((z + 1) / 2) };
  });
}

/** A net of lit points that turns slowly, with signals running through it. */
function drawNet(x: CanvasRenderingContext2D, { palette, solid }: Design, pose: Pose): void {
  const radius = solid.halfWidth;
  const strong = Math.min(1, 0.4 + 0.6 * Math.min(1, pose.eyesOpen) + pose.smile * 0.25);
  const glow = blend(palette.glow, RED, pose.alarm);
  const line = blend(palette.body, RED, pose.alarm);
  const light = blend(palette.light, "#ffc9c9", pose.alarm);
  const knots = turnNet(pose, radius);
  const signals = NET.rounds.map((round, i) => signalAt(round, pose.flow, i * 7.3));

  x.save();
  x.translate(0, -solid.y);
  // A dark ball behind it, or a light desktop would swallow the lines.
  const night = x.createRadialGradient(0, 0, 0, 0, 0, radius * 1.2);
  night.addColorStop(0, "rgba(17,16,20,.86)");
  night.addColorStop(0.96, "rgba(17,16,20,.86)");
  night.addColorStop(1, "rgba(17,16,20,0)");
  x.fillStyle = night;
  x.fillRect(-radius * 1.2, -radius * 1.2, radius * 2.4, radius * 2.4);
  lightAt(x, 0, 0, radius * 0.95, glow, 0.34 * strong);

  x.lineCap = "round";
  NET.links.forEach(([a, b], i) => {
    const [from, to] = [knots[a]!, knots[b]!];
    const front = (from.front + to.front) / 2;
    // On an error a part of the net lets go.
    const held = i % 3 === 0 ? 1 - pose.alarm * 0.85 : 1;
    x.strokeStyle = rgba(line, (0.16 + 0.7 * front) * strong * held);
    x.lineWidth = 1 + 1.3 * front;
    x.beginPath();
    x.moveTo(from.x, from.y);
    x.lineTo(to.x, to.y);
    x.stroke();
  });

  // How lit each point is by the signals that leave it or reach it.
  const lit = knots.map(() => pose.smile * 0.8);
  for (const { from, to, share } of signals) {
    lit[from] = Math.max(lit[from]!, 1 - share);
    lit[to] = Math.max(lit[to]!, share);
  }
  const backToFront = knots.map((knot, i) => ({ ...knot, lit: lit[i]! })).sort((a, b) => a.front - b.front);
  for (const knot of backToFront) {
    const size = 2.3 + 2.7 * knot.front + knot.lit * 1.2;
    lightAt(x, knot.x, knot.y, size * 3.2, glow, (0.12 + 0.3 * knot.front + 0.35 * knot.lit) * strong);
    disc(x, knot.x, knot.y, size, rgba(blend(line, light, 0.35 + 0.65 * knot.lit), (0.35 + 0.65 * knot.front) * strong));
  }

  if (pose.time > 0 && pose.state !== "resting") {
    for (const { from, to, share } of signals) {
      const [a, b] = [knots[from]!, knots[to]!];
      const front = a.front + (b.front - a.front) * share;
      const [cx, cy] = [a.x + (b.x - a.x) * share, a.y + (b.y - a.y) * share];
      lightAt(x, cx, cy, 11, light, 0.35 + 0.55 * front);
      disc(x, cx, cy, 1.5 + front, rgba("#ffffff", 0.4 + 0.6 * front));
    }
  }
  // It calls: rings that leave it, one after the other.
  if (pose.state === "asking") {
    for (const offset of pose.time > 0 ? [0, 0.5] : [0.3]) {
      const wave = (pose.time * 0.7 + offset) % 1;
      ring(x, radius * (1.2 + wave * 0.35), 2.4 - wave, rgba(glow, (1 - wave) * 0.75));
    }
  }
  x.restore();
}

function drawEyes(x: CanvasRenderingContext2D, design: Design, pose: Pose): void {
  const { eyes } = design;
  if (!eyes) return;
  const lit = eyes.glow > 0;
  const color = lit ? blend(eyes.color, RED, pose.alarm) : eyes.color;
  x.save();
  x.lineCap = "round";
  for (const side of [-1, 1]) {
    const cx = side * eyes.x + pose.gazeX * 13;
    const cy = eyes.y + pose.gazeY * 8;
    const radius = eyes.width * 1.5;
    if (lit) lightAt(x, cx, cy, eyes.height + eyes.glow, color, 0.42 * (0.35 + 0.65 * Math.min(1, pose.eyesOpen)));
    x.fillStyle = color;
    x.strokeStyle = color;
    x.lineWidth = Math.max(3, eyes.width * 0.72);
    x.beginPath();
    if (pose.smile > 0.5) {
      x.arc(cx, cy + radius * 0.5, radius, Math.PI * 1.13, Math.PI * 1.87);
      x.stroke();
      continue;
    }
    if (pose.state === "resting" && pose.eyesOpen < 0.3) {
      x.arc(cx, cy - radius * 0.4, radius, Math.PI * 0.15, Math.PI * 0.85);
      x.stroke();
      continue;
    }
    // The far eye narrows when the head turns.
    const half = eyes.width * (1 - Math.max(0, side * pose.gazeX) * 0.22);
    const tall = Math.max(1.6, eyes.height * Math.max(0.03, pose.eyesOpen));
    x.save();
    // Sad: the outer end of each eye drops.
    if (pose.alarm > 0.05) {
      x.translate(cx, cy);
      x.rotate(side * pose.alarm * 0.28);
      x.translate(-cx, -cy);
    }
    x.roundRect(cx - half, cy - tall, half * 2, tall * 2, Math.min(half, tall));
    x.fill();
    if (!lit && pose.eyesOpen > 0.4) {
      disc(x, cx - half * 0.22, cy - tall * 0.48, half * 0.4, "rgba(255,255,255,.92)");
      disc(x, cx + half * 0.25, cy + tall * 0.45, half * 0.26, "rgba(255,255,255,.3)");
    }
    x.restore();
  }
  x.restore();
}

/** The companion alone, feet at the origin. */
function drawCompanion(x: CanvasRenderingContext2D, design: Design, pose: Pose = AT_EASE): void {
  if (design.model === "net") {
    drawNet(x, design, pose);
    return;
  }
  const { solid, palette } = design;
  x.save();
  x.imageSmoothingQuality = "high";
  if (design.model === "visor") {
    // The jet that keeps it up.
    const jet = 0.62 + Math.sin(pose.time * 9) * 0.08;
    x.save();
    x.scale(1, 0.34);
    lightAt(x, 0, -14, 44, blend(palette.glow, RED, pose.alarm), jet * Math.min(1, 0.3 + pose.eyesOpen));
    lightAt(x, 0, -14, 20, "#ffffff", jet * 0.6);
    x.restore();
  }
  const picture = pictureOf(`${design.id} ${pose.pixels}`, () => shadeBody(design, pose.pixels));
  if (picture) {
    // One pixel of margin on every side, for the soft outline.
    const pixel = 1 / pose.pixels;
    x.drawImage(picture, -solid.halfWidth - pixel, -solid.y - solid.above - pixel, picture.width * pixel, picture.height * pixel);
  }
  drawEyes(x, design, pose);
  x.restore();
}

function drawBuddy(x: CanvasRenderingContext2D, design: Design, scene: Scene, alive: boolean, pixels: number): void {
  const { buddy, state, time } = scene;
  const { palette } = design;
  const alarm = clamp01(buddy.alarm.v);
  x.save();
  x.translate(buddy.x.v, buddy.y.v);
  if (state === "asking" && alive) {
    const wave = (time * 0.9) % 1;
    ring(x, 14 + wave * 22, 2, rgba(palette.glow, (1 - wave) * 0.7));
  }
  const size = Math.max(0.2, buddy.size.v / BALL) * 0.82;
  x.scale(size, size);
  x.globalAlpha = state === "resting" ? 0.75 : 1;
  lightAt(x, 0, 0, BALL * 2.1, blend(palette.glow, RED, alarm), state === "resting" ? 0.12 : 0.36);
  const ball = (color: string, alpha: number) => {
    const picture = alpha > 0.01 ? pictureOf(`ball ${color} ${pixels}`, () => shadeBall(color, pixels)) : null;
    if (!picture) return;
    x.globalAlpha *= alpha;
    x.drawImage(picture, -BALL - 1 / pixels, -BALL - 1 / pixels, picture.width / pixels, picture.height / pixels);
  };
  ball(palette.glow, 1);
  ball(RED, alarm);
  x.restore();
}

/** Seconds in which it shrinks to a point; the point then has the rest. */
const SHRINK = 0.55;

interface SceneOptions {
  ambient: boolean;
  still: boolean;
  /** Device pixels per unit. */
  pixels: number;
}

/** The whole scene in its own units; the caller has set scale and cleared. */
export function drawScene(x: CanvasRenderingContext2D, design: Design, scene: Scene, options: SceneOptions): void {
  const { dying } = scene;
  if (dying === null) {
    drawAlive(x, design, scene, options);
    return;
  }
  const middle = scene.y - scene.lift - design.height / 2;
  if (dying < SHRINK) {
    const size = 1 - (dying / SHRINK) ** 2;
    x.save();
    x.translate(scene.x, middle);
    x.scale(size, size);
    x.translate(-scene.x, -middle);
    drawAlive(x, design, scene, options);
    x.restore();
  }
  const spark = clamp01(dying / SHRINK) * clamp01(1 - (dying - SHRINK) / (DEATH - SHRINK));
  lightAt(x, scene.x, middle, 6 + 30 * spark, design.palette.light, spark);
  disc(x, scene.x, middle, 4 * spark, rgba("#ffffff", spark));
}

function drawAlive(x: CanvasRenderingContext2D, design: Design, scene: Scene, options: SceneOptions): void {
  const alive = options.ambient && !options.still;
  const squash = scene.squash.v;
  const feet = scene.y - scene.lift;
  const tall = design.height * squash;

  // Shadow on the ground: smaller, lighter and softer the higher it is.
  const up = clamp01((scene.ground - feet) / 260);
  x.save();
  x.translate(scene.x, scene.ground + 4);
  x.scale(1, 0.14);
  const wide = ((design.solid.halfWidth * 1.15) / Math.sqrt(squash)) * (1 - up * 0.35);
  lightAt(x, 0, 0, wide, "#000000", 0.62 * (1 - up * 0.8));
  if (design.character.floats) lightAt(x, 0, 0, wide * 0.9, design.palette.glow, 0.2 * (1 - up));
  x.restore();

  const { buddy } = design.character;
  if (buddy && scene.buddy.behind) drawBuddy(x, design, scene, alive, options.pixels);
  x.save();
  x.translate(scene.x, feet);
  if (scene.turn) {
    x.translate(0, -tall / 2);
    x.rotate(scene.turn);
    x.translate(0, tall / 2);
  }
  x.transform(1, 0, -scene.lean.v, 1, 0, 0);
  x.scale(1 / Math.sqrt(squash), squash);
  drawCompanion(x, design, {
    gazeX: scene.gazeX.v,
    gazeY: scene.gazeY.v,
    eyesOpen: scene.eyesOpen.v,
    smile: scene.smile.v,
    alarm: clamp01(scene.buddy.alarm.v),
    state: scene.state,
    time: alive ? scene.time : 0,
    flow: alive ? scene.flow : 0,
    pixels: options.pixels,
  });
  x.restore();
  if (buddy && !scene.buddy.behind) drawBuddy(x, design, scene, alive, options.pixels);

  if (scene.state === "resting" && alive) {
    for (const offset of [0, 0.5]) {
      const rise = (scene.time * 0.32 + offset) % 1;
      x.save();
      x.globalAlpha = Math.sin(rise * Math.PI) * 0.7;
      x.fillStyle = "#b9bcc4";
      x.font = `600 ${12 + rise * 8}px system-ui, sans-serif`;
      x.fillText("z", scene.x + 50 + rise * 22 + Math.sin(rise * 7) * 4, feet - tall - rise * 46);
      x.restore();
    }
  }
}

/** A still portrait, feet near the bottom of a `width` × `height` canvas. */
export function drawPortrait(x: CanvasRenderingContext2D, design: Design, width: number, height: number): void {
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, width, height);
  const pixels = height / 150;
  x.translate(width / 2, height - 18 * pixels);
  x.scale(pixels, pixels);
  drawCompanion(x, design, { ...AT_EASE, pixels });
}
