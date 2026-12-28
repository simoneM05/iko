import type { PaneId } from "../layout-state";

/** Where the top-right panels are and how big: plain geometry, in CSS pixels
 *  of the window. The state is in use-panels.ts. */

export interface Size {
  w: number;
  h: number;
}
export interface Rect extends Size {
  x: number;
  y: number;
}
/** What is remembered of a panel. No height: as tall as what is in it. */
export interface Kept {
  w?: number;
  h?: number;
  docked?: boolean;
  /** Width of the glass beside it (a diff, a file). */
  side?: number;
}

export const WIDTHS: Record<PaneId, number> = { tasks: 388, changes: 440, terminal: 720, files: 440, artifacts: 560, site: 560 };
export const MIN_W = 340;
export const MIN_H = 240;
/** The glass beside a panel: its first width, and the least it is pulled to. */
export const SIDE_W = 612;
/** From the edges of the window. */
export const EDGE = 8;
const GAP = 8;
/** What the conversation always keeps when panels sit beside it. */
export const CHAT_MIN = 420;

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, Math.max(min, max)));

export const fitWidth = (w: number, view: Size) => clamp(w, Math.min(MIN_W, view.w - 2 * EDGE), view.w - 2 * EDGE);

/** A new panel opens right under its button, its right edge on the button's.
 *  Where one is already open it goes beside it, or a step below it. */
export function spawn(button: { right: number; bottom: number } | null, w: number, others: readonly Rect[], view: Size): { x: number; y: number } {
  const right = button?.right ?? view.w - 2 * EDGE;
  const y = (button?.bottom ?? 44) + GAP;
  let x = clamp(right - w, EDGE, view.w - EDGE - w);
  const hit = (at: number) => others.filter((o) => at < o.x + o.w && at + w > o.x);
  if (hit(x).length === 0) return { x, y };
  const beside = Math.min(...others.map((o) => o.x)) - GAP - w;
  if (beside >= EDGE) return { x: beside, y };
  x = clamp(x - 28 * others.length, EDGE, view.w - EDGE - w);
  return { x, y: y + 28 * others.length };
}

/** Whatever was asked, a panel that can be reached: inside the window. */
export function fit(at: { x: number; y: number }, kept: Kept, id: PaneId, view: Size): Rect & { auto: boolean } {
  const w = fitWidth(kept.w ?? WIDTHS[id], view);
  // Low in the window it is shorter, and as tall as before once back up.
  const y = clamp(at.y, EDGE, view.h - EDGE - MIN_H);
  return { x: clamp(at.x, EDGE, view.w - EDGE - w), y, w, h: Math.min(kept.h ?? Infinity, view.h - EDGE - y), auto: kept.h === undefined };
}

/** Whether the glass beside a panel opens on its right: where there is more room. */
export const sideOnRight = (panel: Rect, view: Size) => panel.x - EDGE < view.w - EDGE - panel.x - panel.w;

/** The widest the glass beside `panel` can be without leaving the window. */
export const sideRoom = (panel: Rect, view: Size) =>
  (sideOnRight(panel, view) ? view.w - EDGE - panel.x - panel.w : panel.x - EDGE) - GAP;

export type Edge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

/** `from` pulled by one edge: the opposite one stays where it is. */
export function pull(from: Rect, edge: Edge, dx: number, dy: number, view: Size): Rect {
  let { x, y, w, h } = from;
  const minW = Math.min(MIN_W, view.w - 2 * EDGE);
  if (edge.includes("e")) w = clamp(from.w + dx, minW, view.w - EDGE - x);
  if (edge.includes("w")) {
    w = clamp(from.w - dx, minW, from.x + from.w - EDGE);
    x = from.x + from.w - w;
  }
  if (edge.includes("s")) h = clamp(from.h + dy, MIN_H, view.h - EDGE - y);
  if (edge.includes("n")) {
    h = clamp(from.h - dy, MIN_H, from.y + from.h - EDGE);
    y = from.y + from.h - h;
  }
  return { x, y, w, h };
}

/** The panels beside the conversation, from the left, and the room they take
 *  from it. `left` is where the conversation starts. They shrink before the
 *  conversation goes under its minimum; those that do not fit at all float. */
export function dock(ids: readonly PaneId[], kept: Partial<Record<PaneId, Kept>>, left: number, view: Size): { rects: Partial<Record<PaneId, Rect>>; room: number } {
  const space = view.w - left - CHAT_MIN - EDGE;
  const fits = ids.slice(0, Math.max(0, Math.floor(space / (MIN_W + GAP))));
  if (fits.length === 0) return { rects: {}, room: 0 };
  const wants = fits.map((id) => Math.max(MIN_W, kept[id]?.w ?? WIDTHS[id]));
  const free = space - fits.length * GAP;
  const extra = wants.reduce((sum, w) => sum + w - MIN_W, 0);
  const share = extra === 0 ? 0 : Math.min(1, (free - fits.length * MIN_W) / extra);
  const widths = wants.map((w) => Math.floor(MIN_W + (w - MIN_W) * share));
  const rects: Partial<Record<PaneId, Rect>> = {};
  let x = view.w - EDGE;
  for (let i = fits.length - 1; i >= 0; i--) {
    x -= widths[i];
    rects[fits[i]] = { x, y: EDGE, w: widths[i], h: view.h - 2 * EDGE };
    x -= GAP;
  }
  return { rects, room: view.w - x - GAP };
}
