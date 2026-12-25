import type { Design, Palette, Solid } from "./models";

/**
 * The solid parts of a companion, lit pixel by pixel: every pixel of a body
 * knows which way its surface faces, so light, rim and reflections fall where
 * they would on a real object. Pure numbers, worked out once per companion and
 * size; painter.ts moves the pictures around.
 */

type Rgb = readonly [number, number, number];
type Rgba = readonly [number, number, number, number];

export interface Picture {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export const rgbOf = (hex: string): Rgb => {
  const channel = (at: number) => parseInt(hex.slice(at, at + 2), 16) / 255;
  return [channel(1), channel(3), channel(5)];
};
const hexOf = (color: Rgb) => `#${color.map((v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0")).join("")}`;

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (from: number, to: number, v: number) => {
  const t = clamp01((v - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale = (a: Rgb, k: number): Rgb => [a[0] * k, a[1] * k, a[2] * k];
const add = (a: Rgb, b: Rgb, k: number): Rgb => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const opaque = ([r, g, b]: Rgb): Rgba => [r, g, b, 1];

/** `from` on its way to `to`: 0 = the first, 1 = the second. */
export const blend = (from: string, to: string, share: number): string =>
  share <= 0 ? from : hexOf(mix(rgbOf(from), rgbOf(to), Math.min(1, share)));

/** Towards the main light: above, left, in front. Unit length, y up. */
const LIGHT = [-0.46, 0.68, 0.571] as const;

/** One point of a surface: where it is, in units of the body, and which way it
 *  faces (y up). */
interface Point {
  x: number;
  y: number;
  nx: number;
  ny: number;
  nz: number;
}

/** Fills a picture that covers `solid`, `pixels` per unit, with soft edges. */
function render(solid: Solid, pixels: number, shade: (p: Point) => Rgba): Picture {
  const width = Math.ceil(solid.halfWidth * 2 * pixels) + 2;
  const height = Math.ceil((solid.above + solid.below) * pixels) + 2;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const up = solid.above - (row - 0.5) / pixels;
    const half = up > 0 ? solid.above : solid.below;
    const round = up > 0 ? solid.roundAbove : solid.roundBelow;
    const y = up / half;
    const ay = Math.abs(y);
    for (let column = 0; column < width; column++) {
      const x = ((column - 0.5) / pixels - solid.halfWidth) / solid.halfWidth;
      const ax = Math.abs(x);
      const far = Math.pow(Math.pow(ax, round) + Math.pow(ay, round), 1 / round);
      if (far > 1.1) continue;
      // Slope of `far`: the way out of the shape, and how fast it gets there.
      const gx = far > 0 ? Math.sign(x) * Math.pow(ax / far, round - 1) : 0;
      const gy = far > 0 ? Math.sign(y) * Math.pow(ay / far, round - 1) : 0;
      const slope = Math.hypot(gx / solid.halfWidth, gy / half) / pixels;
      const cover = clamp01((1 - far) / (slope || 1) + 0.5);
      if (cover === 0) continue;
      const out = Math.min(1, far);
      const length = Math.hypot(gx, gy) || 1;
      const color = shade({
        x,
        y,
        nx: (gx / length) * out,
        ny: (gy / length) * out,
        nz: Math.sqrt(1 - out * out),
      });
      const at = (row * width + column) * 4;
      data[at] = color[0] * 255;
      data[at + 1] = color[1] * 255;
      data[at + 2] = color[2] * 255;
      data[at + 3] = color[3] * cover * 255;
    }
  }
  return { width, height, data };
}

const facing = (p: Point) => p.nx * LIGHT[0] + p.ny * LIGHT[1] + p.nz * LIGHT[2];

/** A soft solid, between clay and silk: no hard reflection, a lit outline. */
function satin(palette: Palette): (p: Point) => Rgb {
  const body = rgbOf(palette.body);
  const dark = rgbOf(palette.dark);
  const light = rgbOf(palette.light);
  return (p) => {
    // Light wraps around: soft things have no hard terminator.
    const lit = clamp01((facing(p) + 0.42) / 1.42);
    let color = mix(mix(body, dark, 0.72), body, smooth(0, 0.62, lit));
    color = mix(color, light, 0.62 * Math.pow(lit, 3.6));
    const shine = Math.pow(clamp01(facing({ ...p, nz: p.nz + 0.55 }) / 1.32), 26);
    color = add(color, [1, 1, 1], shine * 0.22);
    // Ground light from below, and the sky along the outline.
    color = add(color, body, clamp01(-p.ny - 0.35) * 0.2);
    color = add(color, light, Math.pow(1 - p.nz, 3) * clamp01(p.ny * 0.7 + 0.35) * 0.34);
    return color;
  };
}

/** Half axes and middle of the visor's screen, in units of its body. */
const SCREEN = { width: 0.78, height: 0.52, y: 0.06, round: 3.4 };

function helmet(palette: Palette): (p: Point) => Rgba {
  const shell = satin(palette);
  const glow = rgbOf(palette.glow);
  return (p) => {
    const x = p.x / SCREEN.width;
    const y = (p.y - SCREEN.y) / SCREEN.height;
    const far = Math.pow(Math.abs(x) ** SCREEN.round + Math.abs(y) ** SCREEN.round, 1 / SCREEN.round);
    // The shell sinks a little around the screen, and catches light below it.
    let color = scale(shell(p), 1 - 0.3 * smooth(1.1, 1.0, far) * (0.4 + 0.6 * smooth(-0.6, 0.6, y)));
    if (far < 1.03) {
      let screen: Rgb = mix([0.035, 0.04, 0.055], [0.1, 0.11, 0.14], clamp01(0.5 + y * 0.6));
      screen = add(screen, glow, 0.13 * Math.exp(-(x * x * 1.6 + (y + 0.05) ** 2 * 3)));
      screen = add(screen, glow, 0.2 * smooth(0.8, 1, far) * clamp01(-y));
      // A long reflection across the upper left.
      const band = smooth(0.3, 0.42, y - x * 0.25) * smooth(0.94, 0.78, far);
      screen = add(screen, [1, 1, 1], band * (0.1 + 0.16 * clamp01(-x)));
      color = mix(color, screen, smooth(1.015, 0.985, far));
    }
    return opaque(color);
  };
}

/** The body of a solid companion at `pixels` per unit. */
export function shadeBody(design: Design, pixels: number): Picture {
  const { solid, palette, model } = design;
  if (model === "visor") return render(solid, pixels, helmet(palette));
  const cloth = satin(palette);
  return render(solid, pixels, (p) => opaque(cloth(p)));
}

/** Radius of the little ball that flies around, in units. */
export const BALL = 11;

/** That ball, polished, in one colour. */
export function shadeBall(color: string, pixels: number): Picture {
  const solid: Solid = { y: 0, halfWidth: BALL, above: BALL, below: BALL, roundAbove: 2, roundBelow: 2 };
  const base = rgbOf(color);
  const paint = satin({ body: color, dark: hexOf(scale(base, 0.42)), light: hexOf(mix(base, [1, 1, 1], 0.72)), glow: color });
  return render(solid, pixels, (p) => {
    const spot = Math.exp(-((p.nx + 0.36) ** 2 + (p.ny - 0.45) ** 2) / 0.022);
    return opaque(add(paint(p), [1, 1, 1], spot * 0.8));
  });
}
