/** Where the window is in the area it floats on. From the right, so it keeps
 *  its side when the area gets wider. */
export interface WindowRect { right: number; top: number; width: number; height: number }
export interface Area { width: number; height: number }
/** The sides that move, as in "left", "bottom" or "top left". */
export type Edge = "left" | "right" | "top" | "bottom" | "top left" | "top right" | "bottom left" | "bottom right";

const LEAST: Area = { width: 380, height: 260 };
const USUAL: Area = { width: 1000, height: 700 };
const between = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/** Its size and place until the user gives it others. */
export function usualRect(area: Area, side: "left" | "right"): WindowRect {
  const width = Math.min(USUAL.width, area.width);
  return { right: side === "right" ? 0 : area.width - width, top: 0, width, height: Math.min(USUAL.height, area.height) };
}

/** The same rect, all inside the area. */
export function fitRect(rect: WindowRect, area: Area): WindowRect {
  const width = Math.min(Math.max(rect.width, LEAST.width), area.width);
  const height = Math.min(Math.max(rect.height, LEAST.height), area.height);
  return { width, height, right: between(rect.right, 0, area.width - width), top: between(rect.top, 0, area.height - height) };
}

export const moveRect = (rect: WindowRect, dx: number, dy: number, area: Area): WindowRect =>
  fitRect({ ...rect, right: rect.right - dx, top: rect.top + dy }, area);

/** Moves the sides of `edge`; the others stay where they are. */
export function resizeRect(rect: WindowRect, edge: Edge, dx: number, dy: number, area: Area): WindowRect {
  const at = { left: area.width - rect.right - rect.width, right: area.width - rect.right, top: rect.top, bottom: rect.top + rect.height };
  const wide = Math.min(LEAST.width, area.width);
  const tall = Math.min(LEAST.height, area.height);
  if (edge.includes("left")) at.left = between(at.left + dx, 0, at.right - wide);
  if (edge.includes("right")) at.right = between(at.right + dx, at.left + wide, area.width);
  if (edge.includes("top")) at.top = between(at.top + dy, 0, at.bottom - tall);
  if (edge.includes("bottom")) at.bottom = between(at.bottom + dy, at.top + tall, area.height);
  return { right: area.width - at.right, top: at.top, width: at.right - at.left, height: at.bottom - at.top };
}
