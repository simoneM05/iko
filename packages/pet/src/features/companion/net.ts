/**
 * The shape of the Net companion: a few points on a sphere, each tied to its
 * neighbours, and the ways a signal takes through them. Pure and always the
 * same: what changes with time is only how it is turned and lit.
 */

/** Few on purpose: it has to read at a glance, and small. */
const POINTS = 20;
const NEIGHBOURS = 3;
const SIGNALS = 3;
/** Links in one signal's round. */
const ROUND = 24;

type Point3 = readonly [x: number, y: number, z: number];

export interface Net {
  /** On a sphere of radius 1. */
  points: readonly Point3[];
  links: readonly (readonly [from: number, to: number])[];
  /** Closed walks along the links: the last point is tied to the first. */
  rounds: readonly (readonly number[])[];
}

function build(): Net {
  const points = Array.from({ length: POINTS }, (_, i): Point3 => {
    // Evenly spread on a spiral, then nudged: a perfect grid looks like a ball.
    const y = 1 - (2 * (i + 0.5)) / POINTS;
    const ring = Math.sqrt(1 - y * y);
    const angle = i * 2.39996 + Math.sin(i * 7.3) * 0.22;
    const reach = 0.95 + Math.sin(i * 4.1) * 0.05;
    return [Math.cos(angle) * ring * reach, y * reach, Math.sin(angle) * ring * reach];
  });
  const links: [number, number][] = [];
  const near: number[][] = points.map(() => []);
  points.forEach((a, i) => {
    points
      .map((b, j) => ({ j, far: Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) }))
      .filter(({ j }) => j !== i)
      .sort((l, r) => l.far - r.far)
      .slice(0, NEIGHBOURS)
      .forEach(({ j }) => {
        if (near[i]!.includes(j)) return;
        near[i]!.push(j);
        near[j]!.push(i);
        links.push([i, j]);
      });
  });
  const rounds = Array.from({ length: SIGNALS }, (_, n) => {
    const way = [Math.floor((n * POINTS) / SIGNALS)];
    // Out along the net, then back the same way: no jump when it starts again.
    for (let i = 0; i < ROUND / 2; i++) {
      const here = way.at(-1)!;
      // Every point has at least NEIGHBOURS links: there is always a way on.
      const on = near[here]!.filter((j) => j !== way.at(-2));
      way.push(on[(i * 5 + n * 3) % on.length]!);
    }
    return [...way, ...way.slice(1, -1).reverse()];
  });
  return { points, links, rounds };
}

export const NET = build();

/** Where a signal is after `flow` seconds: between which points, how far. */
export function signalAt(round: readonly number[], flow: number, phase: number): { from: number; to: number; share: number } {
  const at = (((flow * 1.7 + phase) % round.length) + round.length) % round.length;
  const step = Math.floor(at) % round.length;
  return { from: round[step]!, to: round[(step + 1) % round.length]!, share: at - Math.floor(at) };
}
