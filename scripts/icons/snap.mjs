// Puts the outline of an icon on the pixel grid, the way a hinted font does.
//
// Fluent centres its 1px lines in the 16px box, so they run from x.5 to x.5: on
// a screen of density 1 that is two grey columns instead of a solid one. The
// same happens to a 45° line whose middle falls between two pixel diagonals
// (every chevron). `snap` moves those lines by half a pixel. A part that can
// move whole keeps its exact shape; a part that also has lines on the grid is
// stretched between the two.

const NUMBER = /-?(?:\d+\.\d*|\.\d+|\d+)(?:e-?\d+)?/y;

/** The contours of a path as points: `{ on, x, y }`, two controls before the end of each curve.
 *  `close` joins the ends, as a fill does; a stroke leaves them open. */
export function contours(d, close = true) {
  const all = [];
  let at = 0, x = 0, y = 0, points = null, lastCubic = null, lastQuad = null, command = "";
  const skip = () => { while (/[\s,]/.test(d[at] ?? "")) at++; };
  const number = () => {
    skip();
    NUMBER.lastIndex = at;
    const found = NUMBER.exec(d);
    if (!found) throw new Error(`no number at ${at} in ${d}`);
    at = NUMBER.lastIndex;
    return Number(found[0]);
  };
  const flag = () => { skip(); return Number(d[at++]); };
  const begin = () => { if (!points) all.push(points = [{ on: true, x, y }]); };
  const line = (nx, ny) => { begin(); points.push({ on: true, x: x = nx, y: y = ny }); };
  const cubic = (ax, ay, bx, by, nx, ny) => {
    begin();
    points.push({ on: false, x: ax, y: ay }, { on: false, x: bx, y: by }, { on: true, x: x = nx, y: y = ny });
  };
  const arc = (rx, ry, turn, large, sweep, nx, ny) => {
    if (turn && rx !== ry) throw new Error(`turned ellipse in ${d}`);
    const dx = (x - nx) / 2, dy = (y - ny) / 2;
    const grow = Math.max(1, Math.hypot(dx / rx, dy / ry));
    rx *= grow; ry *= grow;
    const k = (dx / rx) ** 2 + (dy / ry) ** 2;
    const q = Math.sqrt(Math.max(0, (1 - k) / k)) * (large === sweep ? -1 : 1);
    const cx = (x + nx) / 2 + q * rx * dy / ry, cy = (y + ny) / 2 - q * ry * dx / rx;
    const from = Math.atan2((y - cy) / ry, (x - cx) / rx);
    let by = Math.atan2((ny - cy) / ry, (nx - cx) / rx) - from;
    if (sweep && by < 0) by += 2 * Math.PI;
    if (!sweep && by > 0) by -= 2 * Math.PI;
    // Cut where the arc touches its box, so those points can be aligned too.
    const way = Math.sign(by), stops = [];
    for (let i = -8; i <= 8; i++) {
      const gone = (i * Math.PI / 2 - from) * way;
      if (gone > 0.01 && gone < Math.abs(by) - 0.01) stops.push(gone);
    }
    let a = from;
    for (const gone of [...stops.sort((m, n) => m - n), Math.abs(by)]) {
      const b = from + gone * way, h = 4 / 3 * Math.tan((b - a) / 4), end = gone === Math.abs(by);
      const ex = end ? nx : cx + rx * Math.cos(b), ey = end ? ny : cy + ry * Math.sin(b);
      cubic(x - h * rx * Math.sin(a), y + h * ry * Math.cos(a), ex + h * rx * Math.sin(b), ey - h * ry * Math.cos(b), ex, ey);
      a = b;
    }
  };
  for (skip(); at < d.length; skip()) {
    if (/[a-z]/i.test(d[at])) command = d[at++];
    const kind = command.toUpperCase(), ox = kind === command ? 0 : x, oy = kind === command ? 0 : y;
    const pair = () => [ox + number(), oy + number()];
    let cubicEnd = null, quadEnd = null;
    if (kind === "M") {
      [x, y] = pair();
      points = null;
      begin();
      command = command === "M" ? "L" : "l";
    } else if (kind === "L") line(...pair());
    else if (kind === "H") line(ox + number(), y);
    else if (kind === "V") line(x, oy + number());
    else if (kind === "C" || kind === "S") {
      const a = kind === "C" ? pair() : lastCubic ? [2 * x - lastCubic[0], 2 * y - lastCubic[1]] : [x, y];
      cubicEnd = pair();
      cubic(...a, ...cubicEnd, ...pair());
    } else if (kind === "Q" || kind === "T") {
      const a = kind === "Q" ? pair() : lastQuad ? [2 * x - lastQuad[0], 2 * y - lastQuad[1]] : [x, y];
      const [nx, ny] = pair();
      cubic(x + 2 / 3 * (a[0] - x), y + 2 / 3 * (a[1] - y), nx + 2 / 3 * (a[0] - nx), ny + 2 / 3 * (a[1] - ny), nx, ny);
      quadEnd = a;
    } else if (kind === "A") arc(number(), number(), number(), flag(), flag(), ...pair());
    else if (kind === "Z") {
      if (points) {
        x = points[0].x; y = points[0].y;
        const last = points.at(-1);
        // The end is the start: one point, or the two could part when moved.
        if (Math.hypot(last.x - x, last.y - y) < 0.02 && points.length > 1) { last.x = x; last.y = y; } else line(x, y);
        points = null;
      }
    } else throw new Error(`command ${command} in ${d}`);
    lastCubic = cubicEnd;
    lastQuad = quadEnd;
  }
  if (close) for (const c of all) if (Math.hypot(c.at(-1).x - c[0].x, c.at(-1).y - c[0].y) > 0.001) c.push({ on: true, x: c[0].x, y: c[0].y });
  return all.filter((c) => c.length > 1);
}

const format = (v) => String(Math.round(v * 100) / 100).replace(/^(-?)0\./, "$1.");
const join = (values) => values.map(format).reduce((s, v) => s + (s && v[0] !== "-" ? " " : "") + v, "");

/** The path of these contours. */
export function path(shapes) {
  return shapes.map((points) => {
    let out = `M${join([points[0].x, points[0].y])}`;
    for (let i = 1; i < points.length; i++) {
      const p = points[i];
      if (!p.on) {
        out += `C${join([p.x, p.y, points[i + 1].x, points[i + 1].y, points[i + 2].x, points[i + 2].y])}`;
        i += 2;
      } else if (i < points.length - 1) {
        const q = points[i - 1];
        out += format(p.x) === format(q.x) ? `V${format(p.y)}` : format(p.y) === format(q.y) ? `H${format(p.x)}` : `L${join([p.x, p.y])}`;
      }
    }
    return `${out}Z`;
  }).join("");
}

/** The straight edges along the axis, at least `min` long: where they are and the points they join. */
function edges(points, axis, min = 0.9) {
  const along = axis === "x" ? "y" : "x", found = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (a.on && b.on && Math.abs(a[axis] - b[axis]) < 0.03 && Math.abs(a[along] - b[along]) >= min) {
      found.push({ at: a[axis], from: i - 1, to: i, length: Math.abs(a[along] - b[along]), way: Math.sign(b[along] - a[along]) });
    }
  }
  return found;
}
const length = (list) => list.reduce((sum, e) => sum + e.length, 0);
const off = (v) => Math.abs(v - Math.round(v)) > 0.06;

/** Pixels of straight edge, in pieces of `min` or more, that fall between two pixels. */
export function offGrid(d, min = 0.9) {
  return length(contours(d).flatMap((c) => [...edges(c, "x", min), ...edges(c, "y", min)]).filter((e) => off(e.at)));
}

/** The coverage of every pixel of the box, 0 to 1, as a 1x screen paints it. */
export function coverage(shapes, size = 16, rows = 8) {
  const grid = new Float64Array(size * size), lines = [];
  for (const points of shapes) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (b.on) { lines.push([a.x, a.y, b.x, b.y]); continue; }
      const c = points[i + 1], e = points[i + 2];
      let px = a.x, py = a.y;
      for (let s = 1; s <= 8; s++) {
        const t = s / 8, u = 1 - t, w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
        const nx = w[0] * a.x + w[1] * b.x + w[2] * c.x + w[3] * e.x, ny = w[0] * a.y + w[1] * b.y + w[2] * c.y + w[3] * e.y;
        lines.push([px, py, nx, ny]);
        px = nx; py = ny;
      }
      i += 2;
    }
  }
  for (let row = 0; row < size * rows; row++) {
    const y = (row + 0.5) / rows, cuts = [];
    for (const [ax, ay, bx, by] of lines) if (ay <= y !== by <= y) cuts.push([ax + (y - ay) / (by - ay) * (bx - ax), by > ay ? 1 : -1]);
    cuts.sort((m, n) => m[0] - n[0]);
    let wind = 0;
    for (let i = 0; i < cuts.length - 1; i++) {
      wind += cuts[i][1];
      if (!wind) continue;
      const from = Math.max(0, cuts[i][0]), to = Math.min(size, cuts[i + 1][0]);
      for (let px = Math.floor(from); px < to; px++) grid[Math.floor(y) * size + px] += (Math.min(to, px + 1) - Math.max(from, px)) / rows;
    }
  }
  return grid;
}

/** How grey the drawing is: 0 when every pixel is full or empty, 0.5 for a line shared by two rows. */
export function softness(shapes, size = 16) {
  let grey = 0, ink = 0;
  for (const a of coverage(shapes, size)) { grey += a * (1 - a); ink += a; }
  return ink ? grey / ink : 0;
}

const area = (points) => points.reduce((sum, p, i) => sum + (i ? points[i - 1].x * p.y - p.x * points[i - 1].y : 0), 0);
const bounds = (points, axis) => {
  const all = points.flatMap((p, i) => {
    if (p.on) return [p[axis]];
    if (points[i - 1].on === false) return [];
    // The middle of the curve is near enough to where it turns.
    return [(points[i - 1][axis] + 3 * p[axis] + 3 * points[i + 1][axis] + points[i + 2][axis]) / 8];
  });
  return [Math.min(...all), Math.max(...all)];
};
const within = (a, b) => ["x", "y"].every((axis) => {
  const [m, n] = bounds(a, axis), [p, q] = bounds(b, axis);
  return m >= p - 0.01 && n <= q + 0.01;
});

/** The parts that can move on their own: an outline with its holes, which turn the other way. */
function parts(shapes) {
  const found = [], placed = [];
  for (const c of [...shapes].sort((m, n) => Math.abs(area(n)) - Math.abs(area(m)))) {
    const around = placed.findLast((other) => within(c, other)), of = found.find(([outline]) => outline === around);
    if (of && area(around) * area(c) < 0) of.push(c);
    else found.push([c]);
    placed.push(c);
  }
  return found;
}

/** The part with its loose edges moved to the grid and the points between them stretched. */
function stretch(part, axis, move) {
  return part.map((points) => {
    const moved = new Map();
    for (const e of edges(points, axis)) for (const i of [e.from, e.to]) moved.set(i, move(e.at));
    const last = points.length - 1;
    // A curve that already touches a line of the grid stays there.
    points.forEach((p, i) => {
      const a = points[i - 1] ?? points.at(-2), b = points[i + 1] ?? points[1];
      const turns = [a, b].every((q) => Math.abs(q[axis] - p[axis]) < 0.03) && !(a.on && b.on);
      if (p.on && turns && !moved.has(i) && !off(p[axis])) moved.set(i, 0);
    });
    // The first and last point are the same one.
    if (moved.has(0) || moved.has(last)) { const v = moved.get(0) ?? moved.get(last); moved.set(0, v); moved.set(last, v); }
    if (!moved.size) return points;
    const fixed = [...moved.keys()].sort((m, n) => m - n);
    return points.map((p, i) => {
      if (moved.has(i)) return { ...p, [axis]: p[axis] + moved.get(i) };
      const before = fixed.findLast((k) => k < i) ?? fixed.at(-1), after = fixed.find((k) => k > i) ?? fixed[0];
      const [low, high] = points[before][axis] <= points[after][axis] ? [before, after] : [after, before];
      const a = points[low][axis], b = points[high][axis], v = p[axis];
      const by = v <= a ? moved.get(low) : v >= b ? moved.get(high) : moved.get(low) + (v - a) / (b - a) * (moved.get(high) - moved.get(low));
      return { ...p, [axis]: v + by };
    });
  });
}

/** Where a loose edge goes: the nearest line of the grid, halves as `mode` says. */
const MODES = { up: () => 1, down: () => -1, out: (middle, centre) => Math.sign(middle - centre) || 1, in: (middle, centre) => Math.sign(centre - middle) || 1 };
function mover(part, axis, mode, size) {
  const found = part.flatMap((c) => edges(c, axis));
  return (at) => {
    if (!off(at)) return Math.round(at) - at;
    const half = Math.abs(at - Math.floor(at) - 0.5) < 0.11;
    if (!half) return Math.round(at) - at;
    // The other side of the same line, so that both sides go the same way.
    const pair = found.find((e) => Math.abs(Math.abs(e.at - at) - 1) < 0.1 && e.way !== found.find((f) => Math.abs(f.at - at) < 0.01)?.way);
    return Math.floor(at) + (MODES[mode](pair ? (pair.at + at) / 2 : at, size / 2) > 0 ? 1 : 0) - at;
  };
}
const shift = (part, axis, by) => by ? part.map((points) => points.map((p) => ({ ...p, [axis]: p[axis] + by }))) : part;

/** What moving costs: less than this gained is not worth it. */
const STEP = 0.008;

const slants = (points) => points.some((b, i) => {
  const a = points[i - 1];
  return i && a.on && b.on && Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) > 1.2;
});

/** The ways a part can sit on one axis, each with what it costs. */
function placings(part, axis, size) {
  const found = part.flatMap((c) => edges(c, axis));
  const loose = found.filter((e) => off(e.at));
  const shifts = [0, 0.5, -0.5].map((by) => ({ cost: by ? 1.5 * STEP : 0, by, apply: (p) => shift(p, axis, by) }));
  // A pixel of loose line in a shape that would have to stretch: left alone.
  if (!loose.length || (loose.length < found.length && length(loose) < 2.5)) return [{ cost: 0, apply: (p) => p }];
  const whole = loose.length === found.length;
  // Stretched, the two sides of a slanted line would no longer be parallel.
  if (whole && part.some(slants)) return shifts;
  return [...(whole ? shifts : shifts.slice(0, 1)), ...Object.keys(MODES).map((mode) => ({ cost: STEP, apply: (p) => stretch(p, axis, mover(part, axis, mode, size)) }))];
}

const middle = (part, axis) => bounds(part[0], axis).reduce((m, n) => m + n) / 2;
const extent = (part, axis) => { const [m, n] = bounds(part[0], axis); return n - m; };

/** A drawing of 45° lines only: the chevrons and the cross. */
const slanted = (shapes) => shapes.every((points) => points.every((b, i) => {
  const a = points[i - 1];
  if (!i || !b.on || !a.on || Math.hypot(a.x - b.x, a.y - b.y) < 1) return true;
  return Math.abs(Math.abs(a.x - b.x) / Math.abs(a.y - b.y) - 1) < 0.05;
}) && points.some((b, i) => i && b.on && points[i - 1].on && Math.hypot(points[i - 1].x - b.x, points[i - 1].y - b.y) > 2.5));

/** Moves it whole, by half a pixel, when its lines fall between two diagonals. */
function snapDiagonals(d, shapes, size) {
  let best = { cost: softness(shapes, size) - 0.02, shapes: null };
  for (const axis of ["x", "y"]) for (const by of [0.5, -0.5]) {
    const moved = shift(shapes, axis, by), [low, high] = shapes.map((c) => bounds(c, axis)).reduce(([m, n], [p, q]) => [Math.min(m, p), Math.max(n, q)]);
    const cost = softness(moved, size) + 0.004 * Math.abs((low + high) / 2 + by - size / 2);
    if (cost < best.cost - 1e-6) best = { cost, shapes: moved };
  }
  return best.shapes ? path(best.shapes) : d;
}

/** The path of an icon with its straight lines on the pixels of a 1x screen. */
export function snap(d, size = 16) {
  const shapes = contours(d);
  if (slanted(shapes)) return snapDiagonals(d, shapes, size);
  let drawn = parts(shapes);
  const first = drawn, before = coverage(drawn.flat(), size).reduce((a, b) => a + b);
  const price = (shapes) => {
    const ink = coverage(shapes, size).reduce((a, b) => a + b);
    // A line that grew or shrank is worse than a soft one.
    return softness(shapes, size) + 2 * Math.max(0, Math.abs(ink / before - 1) - 0.03);
  };
  // A dot under a bar (or beside a row) is not on its own: it follows.
  const dot = (part) => extent(part, "x") <= 2.6 && extent(part, "y") <= 2.6;
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < first.length; i++) {
      if (dot(first[i]) && first.length > 1) continue;
      let best = null;
      for (const x of placings(first[i], "x", size)) for (const y of placings(first[i], "y", size)) {
        const mine = y.apply(x.apply(first[i])), next = drawn.map((part, k) => k === i ? mine : part);
        for (const axis of ["x", "y"]) {
          const by = middle(mine, axis) - middle(first[i], axis);
          first.forEach((part, k) => {
            if (k !== i && dot(part) && !within(part[0], first[i][0]) && Math.abs(middle(part, axis) - middle(first[i], axis)) < 0.15) {
              const other = axis === "x" ? "y" : "x", kept = middle(next[k], other) - middle(part, other);
              next[k] = shift(shift(part, axis, by), other, kept);
            }
          });
        }
        const outside = mine.flat().some((p) => p.on && Math.min(p.x, p.y, size - p.x, size - p.y) < -0.01);
        const centre = Math.abs(middle(mine, "x") - size / 2) + Math.abs(middle(mine, "y") - size / 2);
        const cost = price(next.flat()) + x.cost + y.cost + 0.004 * centre + (outside ? 1 : 0);
        if (!best || cost < best.cost - 1e-6) best = { cost, next };
      }
      drawn = best.next;
    }
  }
  return drawn.every((part, i) => part === first[i]) ? d : path(drawn.flat());
}
