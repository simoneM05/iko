import type { Design } from "./expand";
import type { CompanionState, Scene } from "./physics";
import { modelById, type ModelId, type Paint, type Palette, type Part, type Slot } from "./models";

/** Draws a companion on a 2D canvas from its data. No state of its own but a
 *  bounded cache of parsed paths. */

export interface Pose {
  gazeX: number;
  gazeY: number;
  eyesOpen: number;
  smile: number;
  state: CompanionState;
  /** Seconds, 0 = no part moves by itself. */
  time: number;
  sway: number;
  /** Device pixels per unit: canvas shadows ignore the transform. */
  pixels: number;
}

const AT_EASE: Pose = { gazeX: 0, gazeY: 0, eyesOpen: 1, smile: 0, state: "working", time: 0, sway: 0, pixels: 1 };

const paths = new Map<string, Path2D>();
function pathOf(d: string): Path2D {
  let path = paths.get(d);
  if (!path) {
    if (paths.size > 200) paths.clear();
    path = new Path2D(d);
    paths.set(d, path);
  }
  return path;
}

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

function mix(from: string, to: string, share: number): string {
  const b = channels(to);
  return `rgb(${channels(from).map((v, i) => Math.round(v + (b[i]! - v) * share)).join(",")})`;
}

function isDark(palette: Palette): boolean {
  return channels(palette.body).reduce((sum, v) => sum + v, 0) < 300;
}

function paintOf(paint: Paint, palette: Palette): string {
  if (paint === "auto") return isDark(palette) ? "#f4f2ec" : "#17181c";
  if (paint === "body" || paint === "dark" || paint === "light" || paint === "glow") return palette[paint];
  return paint;
}

const RHYTHM: Record<CompanionState, number> = { working: 4.2, asking: 6, done: 7, error: 1.4, resting: 1.2 };

function drawPart(x: CanvasRenderingContext2D, part: Part, palette: Palette, pose: Pose): void {
  const beat = pose.time * RHYTHM[pose.state];
  const amount = part.amount ?? 0.3;
  const color = paintOf(part.color, palette);
  for (const side of part.mirror ? [1, -1] : [1]) {
    x.save();
    if (part.shift) x.translate(0, part.shift);
    if (part.onFace) x.translate(pose.gazeX * 13, pose.gazeY * 7);
    x.scale(side, 1);
    if (part.move) {
      const [px, py] = part.pivot ?? [0, 0];
      x.translate(px, py);
      if (part.move === "wave") x.rotate(Math.sin(beat + px * 0.06 + (side < 0 ? 0.7 : 0)) * amount + pose.sway * 0.3 * side);
      else if (part.move === "spring") x.rotate(pose.sway * amount * side);
      else if (part.move === "spin") x.rotate(pose.time * amount);
      else if (part.move === "pulse") {
        const size = 1 + Math.sin(beat) * amount;
        x.scale(size, size);
      } else if (part.move === "voice") {
        x.scale(1, pose.state === "resting" ? 0.25 : 0.45 + 0.75 * Math.abs(Math.sin(beat * 1.3 + px * 0.5)));
      }
      x.translate(-px, -py);
    }
    x.globalAlpha *= (part.opacity ?? 1) * (part.move === "blink" && (pose.time * 1.4) % 1 > 0.55 ? 0 : 1);
    if (part.glow) {
      x.shadowBlur = part.glow * pose.pixels;
      x.shadowColor = color;
    }
    if (part.stroke) {
      x.strokeStyle = color;
      x.lineWidth = part.stroke;
      x.lineCap = "round";
      x.lineJoin = "round";
      x.stroke(pathOf(part.d));
    } else {
      x.fillStyle = color;
      x.fill(pathOf(part.d));
    }
    x.restore();
  }
}

function drawBody(x: CanvasRenderingContext2D, design: Design, pose: Pose): void {
  const { body, palette } = design;
  const dark = isDark(palette);
  const outline = pathOf(body.d);
  if (body.glass) {
    x.save();
    x.globalAlpha = 0.26;
    x.fillStyle = palette.body;
    x.fill(outline);
    x.globalAlpha = 0.7;
    x.strokeStyle = palette.light;
    x.lineWidth = 2;
    x.stroke(outline);
    x.restore();
  } else {
    const fill = x.createLinearGradient(0, -body.height, 0, 0);
    fill.addColorStop(0, mix(palette.body, "#ffffff", dark ? 0.1 : 0.16));
    fill.addColorStop(0.4, palette.body);
    fill.addColorStop(1, mix(palette.body, "#1a1c2a", dark ? 0.3 : 0.16));
    x.fillStyle = fill;
    x.fill(outline);
  }
  x.save();
  x.clip(outline);
  for (const part of design.parts) if (part.inside) drawPart(x, part, palette, pose);
  if (!body.glass) {
    const shade = x.createLinearGradient(0, -body.height * 0.4, 0, 0);
    shade.addColorStop(0, "rgba(20,20,40,0)");
    shade.addColorStop(1, "rgba(20,20,40,.16)");
    x.fillStyle = shade;
    x.fillRect(-140, -body.height * 0.4, 280, body.height * 0.4 + 10);
  }
  x.restore();
  if (dark) {
    x.strokeStyle = "rgba(255,255,255,.16)";
    x.lineWidth = 1.2;
    x.stroke(outline);
  }
}

function drawEyes(x: CanvasRenderingContext2D, design: Design, pose: Pose): void {
  const { eyes, palette } = design;
  const color = paintOf(eyes.color, palette);
  const width = eyes.width * design.eyeScale;
  const height = eyes.height * design.eyeScale;
  x.save();
  if (eyes.glow) {
    x.shadowBlur = eyes.glow * pose.pixels;
    x.shadowColor = color;
  }
  x.fillStyle = color;
  x.strokeStyle = color;
  x.lineCap = "round";
  for (const side of [-1, 1]) {
    const cx = side * eyes.x + pose.gazeX * 15;
    const cy = eyes.y + pose.gazeY * 9;
    const radius = width * 1.45;
    x.beginPath();
    x.lineWidth = Math.max(3, width * 0.62);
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
    const half = width * (1 - Math.max(0, side * pose.gazeX) * 0.22);
    const tall = Math.max(1.4, height * Math.max(0.03, pose.eyesOpen));
    if (eyes.square) x.roundRect(cx - half, cy - tall, half * 2, tall * 2, Math.min(2.5, tall));
    else x.ellipse(cx, cy, half, tall, 0, 0, Math.PI * 2);
    x.fill();
    if (eyes.shine && pose.eyesOpen > 0.4) {
      x.fillStyle = isDark(palette) ? palette.body : "#ffffff";
      x.beginPath();
      x.arc(cx + width * 0.28, cy - tall * 0.36, width * 0.32, 0, Math.PI * 2);
      x.fill();
      x.fillStyle = color;
    }
    if (pose.state === "error") {
      x.lineWidth = 3.4;
      x.beginPath();
      x.moveTo(cx - side * width, cy - height - 8);
      x.lineTo(cx + side * width * 1.1, cy - height - 2);
      x.stroke();
    }
  }
  x.restore();
}

/** The companion alone, feet at the origin. */
export function drawCompanion(x: CanvasRenderingContext2D, design: Design, pose: Pose = AT_EASE): void {
  x.save();
  x.scale(design.width, design.height);
  for (const part of design.parts) if (part.behind) drawPart(x, part, design.palette, pose);
  drawBody(x, design, pose);
  for (const part of design.parts) {
    if (!part.behind && !part.inside && !part.over) drawPart(x, part, design.palette, pose);
  }
  drawEyes(x, design, pose);
  for (const part of design.parts) if (part.over) drawPart(x, part, design.palette, pose);
  x.restore();
}

function drawBuddyShape(x: CanvasRenderingContext2D, design: Design, color: string): void {
  x.fillStyle = color;
  x.fill(pathOf(design.buddy.d));
  if (design.buddy.sign) {
    x.strokeStyle = "rgba(255,255,255,.55)";
    x.lineWidth = 1.7;
    x.lineCap = "round";
    x.stroke(pathOf(design.buddy.sign));
  }
}

function drawBuddy(x: CanvasRenderingContext2D, design: Design, scene: Scene, alive: boolean): void {
  const { buddy, state, time } = scene;
  const color = mix(paintOf(design.buddy.color, design.palette), "#e5484d", Math.max(0, Math.min(1, buddy.alarm.v)));
  x.save();
  x.translate(buddy.x.v, buddy.y.v);
  if (state === "asking" && alive) {
    const wave = (time * 0.9) % 1;
    x.globalAlpha = (1 - wave) * 0.7;
    x.strokeStyle = color;
    x.lineWidth = 2;
    x.beginPath();
    x.arc(0, 0, 14 + wave * 22, 0, Math.PI * 2);
    x.stroke();
  }
  x.globalAlpha = state === "resting" ? 0.6 : 1;
  const size = Math.max(0.2, buddy.size.v / 11);
  x.scale(size, size);
  if (state === "working" && alive) x.rotate(Math.sin(time * 2.5) * 0.35);
  drawBuddyShape(x, design, color);
  x.restore();
}

/** The whole scene in its own units; the caller has set scale and cleared. */
export function drawScene(
  x: CanvasRenderingContext2D,
  design: Design,
  scene: Scene,
  options: { ambient: boolean; still: boolean; pixels: number },
): void {
  const alive = options.ambient && !options.still;
  const squash = scene.squash.v;
  const feet = scene.y - scene.lift;
  const tall = design.body.height * design.height * squash;

  // Shadows on the ground, smaller the higher it is.
  const up = Math.min(1, (scene.ground - feet) / 260);
  x.fillStyle = `rgba(0,0,0,${0.34 * (1 - up * 0.75)})`;
  x.beginPath();
  x.ellipse(scene.x, scene.ground + 3, (68 / Math.sqrt(squash)) * (1 - up * 0.45), 7 * (1 - up * 0.5), 0, 0, Math.PI * 2);
  x.fill();

  if (scene.buddy.behind) drawBuddy(x, design, scene, alive);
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
    state: scene.state,
    time: alive ? scene.time : 0,
    sway: options.still ? 0 : scene.sway.v,
    pixels: options.pixels,
  });
  x.restore();
  if (!scene.buddy.behind) drawBuddy(x, design, scene, alive);

  if (scene.state === "resting" && alive) {
    for (const offset of [0, 0.5]) {
      const rise = (scene.time * 0.32 + offset) % 1;
      x.save();
      x.globalAlpha = Math.sin(rise * Math.PI) * 0.7;
      x.fillStyle = "#b9bcc4";
      x.font = `600 ${12 + rise * 8}px system-ui, sans-serif`;
      x.fillText(
        "z",
        scene.x + 50 + rise * 22 + Math.sin(rise * 7) * 4,
        feet - design.body.top * design.height * squash - rise * 46,
      );
      x.restore();
    }
  }
}

/** A still portrait, feet near the bottom of a `width` × `height` canvas. */
export function drawPortrait(x: CanvasRenderingContext2D, design: Design, width: number, height: number): void {
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, width, height);
  const size = height / 176;
  x.translate(width / 2, height - 18 * size);
  x.scale(size * 0.9, size * 0.9);
  drawCompanion(x, design, { ...AT_EASE, pixels: size });
}

/** Where each kind of piece sits in a 96px tile: feet at (x, y), and scale. */
const TILE: Record<Exclude<Slot, "buddy">, readonly [number, number, number]> = {
  body: [48, 86, 0.6],
  head: [48, 104, 0.66],
  face: [48, 92, 0.72],
  sides: [48, 74, 0.46],
  details: [48, 82, 0.58],
  base: [48, 74, 0.78],
  mouth: [48, 100, 1.4],
};

/** One piece of the catalogue in the colours of `design`, over the outline of
 *  the model it comes from. `ink` draws that outline: it follows the theme. */
export function drawPiece(
  x: CanvasRenderingContext2D,
  slot: Slot,
  id: ModelId,
  design: Design,
  size: number,
  ink: string,
): void {
  const model = modelById(id);
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.clearRect(0, 0, size, size);
  x.scale(size / 96, size / 96);
  if (slot === "buddy") {
    x.translate(48, 48);
    x.scale(2, 2);
    drawBuddyShape(x, { ...design, buddy: model.buddy }, paintOf(model.buddy.color, design.palette));
    return;
  }
  const [left, bottom, scale] = TILE[slot];
  x.translate(left, bottom);
  x.scale(scale, scale);
  const pose = { ...AT_EASE, pixels: size / 96 };
  const { palette } = design;
  if (slot === "body") {
    const parts = model.parts.filter((part) => part.group === "details");
    for (const part of parts) if (part.behind) drawPart(x, part, palette, pose);
    drawBody(x, { ...design, body: model.body, parts }, pose);
    for (const part of parts) if (!part.behind && !part.inside) drawPart(x, part, palette, pose);
    return;
  }
  const onFace = slot === "mouth" || slot === "face";
  x.save();
  x.globalAlpha = onFace ? 1 : 0.22;
  x.fillStyle = onFace ? "#565c6c" : ink;
  x.fill(pathOf(model.body.d));
  x.restore();
  for (const part of model.parts) if (part.group === slot) drawPart(x, part, palette, pose);
  if (slot === "face") drawEyes(x, { ...design, eyes: model.eyes, eyeScale: 1 }, pose);
}
