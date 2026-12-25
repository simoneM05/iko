/** Where the blocks of the context map go: as large as they weigh, heaviest
 *  first from the top left, and none too small to read. Few fill the space
 *  as a squarified treemap; many are justified rows, as tall as it takes. */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const GAP = 6;
export const MIN_WIDTH = 134;
export const MIN_HEIGHT = 68;
/** From here on it is rows. */
const MAX_SQUARIFIED = 9;
const MAX_COLUMNS = 5;
/** From here on rows keep the height of their weight, and the map scrolls. */
const MANY = 24;

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/** `areas` fill `width` × `height` exactly. */
function squarify(areas: readonly number[], width: number, height: number): Rect[] {
  let [x, y, w, h] = [-GAP / 2, -GAP / 2, width + GAP, height + GAP];
  const queue = [...areas];
  const out: Rect[] = [];
  const worst = (row: number[], side: number) => {
    const total = sum(row);
    return Math.max(...row.map((area) => Math.max((side * side * area) / (total * total), (total * total) / (side * side * area))));
  };
  while (queue.length > 0) {
    const side = Math.min(w, h);
    const row = [queue.shift()!];
    while (queue.length > 0 && worst([...row, queue[0]], side) <= worst(row, side)) row.push(queue.shift()!);
    const thickness = sum(row) / side;
    let along = 0;
    for (const area of row) {
      const length = area / thickness;
      const [bx, by, bw, bh] = w >= h ? [x, y + along, thickness, length] : [x + along, y, length, thickness];
      along += length;
      const left = Math.round(bx + GAP / 2);
      const top = Math.round(by + GAP / 2);
      out.push({ x: left, y: top, w: Math.round(bx + bw - GAP / 2) - left, h: Math.round(by + bh - GAP / 2) - top });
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

/** Widths of one row: by weight, none under the minimum. */
function widths(weights: readonly number[], room: number): number[] {
  const total = sum(weights);
  let out = weights.map((weight) => (weight / total) * room);
  for (let round = 0; round < weights.length; round++) {
    const low = out.map((width) => width <= MIN_WIDTH + 0.01);
    const free = room - low.filter(Boolean).length * MIN_WIDTH;
    const taken = sum(out.filter((_, index) => !low[index]));
    out = out.map((width, index) => (low[index] ? MIN_WIDTH : (width / taken) * free));
  }
  return out;
}

function rows(weights: readonly number[], width: number, height: number): { rects: Rect[]; height: number } {
  const count = weights.length;
  const columns = Math.max(1, Math.min(MAX_COLUMNS, Math.floor((width + GAP) / (MIN_WIDTH + GAP))));
  const scale = (width * Math.max(height, Math.ceil(count / 4.4) * 82)) / sum(weights);
  const split: number[][] = [];
  for (let at = 0; at < count; ) {
    let best = 1;
    let distance = Infinity;
    for (let size = 1; size <= columns && at + size <= count; size++) {
      const tall = Math.max(MIN_HEIGHT, (sum(weights.slice(at, at + size)) * scale) / width);
      const off = Math.abs(Math.log(width / size / tall / 1.75));
      if (off < distance) [best, distance] = [size, off];
    }
    // The last one would have a whole row for itself.
    if (count - at - best === 1 && best < columns) best++;
    split.push(weights.slice(at, at + best));
    at += best;
  }
  let heights = split.map((row) => Math.max(MIN_HEIGHT, (sum(row) * scale) / width - GAP));
  const goal = Math.max(height, split.length * (MIN_HEIGHT + GAP)) - (split.length - 1) * GAP;
  if (count < MANY || sum(heights) < goal) {
    const room = goal - MIN_HEIGHT * split.length;
    const extra = heights.map((tall) => tall - MIN_HEIGHT);
    const total = sum(extra);
    heights = extra.map((more) => MIN_HEIGHT + (total > 0 ? more / total : 1 / split.length) * room);
  }
  const rects: Rect[] = [];
  let y = 0;
  split.forEach((row, index) => {
    const top = Math.round(y);
    const bottom = Math.round(y + heights[index]);
    let x = 0;
    widths(row, width - (row.length - 1) * GAP).forEach((wide, column) => {
      const left = Math.round(x);
      const right = column === row.length - 1 ? width : Math.round(x + wide);
      rects.push({ x: left, y: top, w: right - left, h: bottom - top });
      x += wide + GAP;
    });
    y += heights[index] + GAP;
  });
  return { rects, height: Math.round(y - GAP) };
}

/** Rectangles for `weights`, in the same order, and how tall they are
 *  together; pass them heaviest first. */
export function layout(weights: readonly number[], width: number, height: number): { rects: Rect[]; height: number } {
  if (weights.length === 0) return { rects: [], height: 0 };
  // Softened, so the light blocks stay readable.
  const soft = weights.map((weight) => Math.max(1, weight) ** 0.72);
  if (weights.length <= MAX_SQUARIFIED) {
    const floor = (0.375 / weights.length) * sum(soft);
    const raised = soft.map((weight) => Math.max(floor, weight));
    const scale = ((width + GAP) * (height + GAP)) / sum(raised);
    const rects = squarify(raised.map((weight) => weight * scale), width, height);
    if (rects.every((rect) => rect.w >= MIN_WIDTH && rect.h >= MIN_HEIGHT)) return { rects, height };
  }
  return rows(soft, width, height);
}
