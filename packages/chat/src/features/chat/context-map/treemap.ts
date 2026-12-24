/** Squarified treemap: every block a rectangle as close to a square as the
 *  weights allow, heaviest first from the top left. */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const TREEMAP_GAP = 6;

/** The visual weight is softened so the light blocks stay readable, with a
 *  floor so none disappears. */
function areas(weights: number[], total: number): number[] {
  const soft = weights.map((weight) => Math.max(0, weight) ** 0.75);
  const sum = soft.reduce((a, b) => a + b, 0) || 1;
  const floor = Math.min(0.08, 0.75 / weights.length) * sum;
  const raised = soft.map((weight) => Math.max(floor, weight));
  const raisedSum = raised.reduce((a, b) => a + b, 0);
  return raised.map((weight) => (weight / raisedSum) * total);
}

/** Rectangles for `weights`, in the same order; pass them heaviest first. */
export function treemap(weights: number[], width: number, height: number, gap = TREEMAP_GAP): Rect[] {
  if (weights.length === 0) return [];
  let [x, y, w, h] = [-gap / 2, -gap / 2, width + gap, height + gap];
  const queue = areas(weights, w * h);
  const out: Rect[] = [];
  const worst = (row: number[], side: number) => {
    const sum = row.reduce((a, b) => a + b, 0);
    return Math.max(...row.map((area) => Math.max((side * side * area) / (sum * sum), (sum * sum) / (side * side * area))));
  };
  while (queue.length > 0) {
    const side = Math.min(w, h);
    const row = [queue.shift()!];
    while (queue.length > 0 && worst([...row, queue[0]], side) <= worst(row, side)) row.push(queue.shift()!);
    const thickness = row.reduce((a, b) => a + b, 0) / side;
    let along = 0;
    for (const area of row) {
      const length = area / thickness;
      const [bx, by, bw, bh] = w >= h ? [x, y + along, thickness, length] : [x + along, y, length, thickness];
      along += length;
      const left = Math.round(bx + gap / 2);
      const top = Math.round(by + gap / 2);
      out.push({
        x: left,
        y: top,
        w: Math.round(bx + bw - gap / 2) - left,
        h: Math.round(by + bh - gap / 2) - top,
      });
    }
    if (w >= h) {
      x += thickness;
      w -= thickness;
    } else {
      y += thickness;
      h -= thickness;
    }
  }
  return out;
}
