import type { ActiveSession } from "../store/persistence";

/**
 * Layout tree of the chat area split (Trellis-style recursive split).
 *
 * Leaf = one split pane (`session: null` means an empty pane, waiting for a session to be dropped in/created);
 * branch = one split, `ratio` is the share taken by first. The tree is plain data: every exported function here
 * is an immutable transform, so the store can compare references and unit tests stay easy.
 *
 * Convention: `row` is a left/right split (first on the left), `col` is a top/bottom split (first on top).
 */

export type SplitDirection = "row" | "col";

/** Drop zone: each of the four edges carves out a split band, the center means "replace/swap". */
export type DropZone = "left" | "right" | "top" | "bottom" | "center";

/** In single-pane mode there is no real pane node, so drops use this as the target. */
export const SOLO_PANE_ID = "solo";

export interface PaneNode {
  kind: "pane";
  id: string;
  session: ActiveSession | null;
}

export interface BranchNode {
  kind: "split";
  id: string;
  direction: SplitDirection;
  ratio: number;
  first: LayoutNode;
  second: LayoutNode;
}

export type LayoutNode = PaneNode | BranchNode;

export const MIN_RATIO = 0.12;
export const MAX_RATIO = 0.88;

export function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));
}

let idCounter = 0;

/** Node ids in the layout are only used at runtime for keys / lookup; they carry no persistence meaning. */
export function nextNodeId(prefix: "pane" | "split"): string {
  idCounter += 1;
  return `${prefix}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function makePane(session: ActiveSession | null, id = nextNodeId("pane")): PaneNode {
  return { kind: "pane", id, session };
}

export function makeBranch(
  direction: SplitDirection,
  first: LayoutNode,
  second: LayoutNode,
  ratio = 0.5,
  id = nextNodeId("split"),
): BranchNode {
  return { kind: "split", id, direction, ratio: clampRatio(ratio), first, second };
}

/** Depth-first list of all panes (render order = visual order). */
export function listPanes(root: LayoutNode | null): PaneNode[] {
  const out: PaneNode[] = [];
  const walk = (node: LayoutNode) => {
    if (node.kind === "pane") {
      out.push(node);
      return;
    }
    walk(node.first);
    walk(node.second);
  };
  if (root) walk(root);
  return out;
}

export function findPane(root: LayoutNode | null, paneId: string): PaneNode | null {
  if (!root) return null;
  if (root.kind === "pane") return root.id === paneId ? root : null;
  return findPane(root.first, paneId) ?? findPane(root.second, paneId);
}

/** Single-pane check: when the whole tree has only one pane, render it as single-pane (no pane title bar). */
export function solePane(root: LayoutNode | null): PaneNode | null {
  return root && root.kind === "pane" ? root : null;
}

/** Map over panes: when `fn` returns the same reference no new tree is built (the store relies on reference equality to bail out). */
export function mapPanes(
  root: LayoutNode,
  fn: (pane: PaneNode) => PaneNode,
): LayoutNode {
  if (root.kind === "pane") return fn(root);
  const first = mapPanes(root.first, fn);
  const second = mapPanes(root.second, fn);
  if (first === root.first && second === root.second) return root;
  return { ...root, first, second };
}

/** Swap a pane's session for another one (used by drops and by back-filling the global active). */
export function updatePaneSession(
  root: LayoutNode,
  paneId: string,
  session: ActiveSession | null,
): LayoutNode {
  return mapPanes(root, (pane) =>
    pane.id === paneId && pane.session !== session ? { ...pane, session } : pane,
  );
}

export function setBranchRatio(
  root: LayoutNode,
  branchId: string,
  ratio: number,
): LayoutNode {
  const next = clampRatio(ratio);
  const walk = (node: LayoutNode): LayoutNode => {
    if (node.kind === "pane") return node;
    const first = walk(node.first);
    const second = walk(node.second);
    if (node.id === branchId) {
      if (first === node.first && second === node.second && next === node.ratio) return node;
      return { ...node, first, second, ratio: next };
    }
    if (first === node.first && second === node.second) return node;
    return { ...node, first, second };
  };
  return walk(root);
}

/** Split a new sibling pane off a pane: `before` = the new pane goes before the original (left/top). */
export function splitPaneWith(
  root: LayoutNode,
  paneId: string,
  position: "before" | "after",
  direction: SplitDirection,
  pane: PaneNode,
): LayoutNode {
  const walk = (node: LayoutNode): LayoutNode => {
    if (node.kind === "pane") {
      if (node.id !== paneId) return node;
      return position === "before"
        ? makeBranch(direction, pane, node)
        : makeBranch(direction, node, pane);
    }
    const first = walk(node.first);
    const second = walk(node.second);
    if (first === node.first && second === node.second) return node;
    return { ...node, first, second };
  };
  return walk(root);
}

/** Remove a pane and collapse its parent branch; returns null when the tree is empty. */
export function removePane(root: LayoutNode, paneId: string): LayoutNode | null {
  const walk = (node: LayoutNode): LayoutNode | null => {
    if (node.kind === "pane") return node.id === paneId ? null : node;
    const first = walk(node.first);
    const second = walk(node.second);
    if (!first && !second) return null;
    if (!first) return second;
    if (!second) return first;
    if (first === node.first && second === node.second) return node;
    return { ...node, first, second };
  };
  return walk(root);
}

/** Drag reorder: detach the source pane and insert it on one edge of the target pane. */
export function movePane(
  root: LayoutNode,
  sourcePaneId: string,
  targetPaneId: string,
  side: Exclude<DropZone, "center">,
): LayoutNode {
  if (sourcePaneId === targetPaneId) return root;
  const source = findPane(root, sourcePaneId);
  if (!source || !findPane(root, targetPaneId)) return root;
  const rest = removePane(root, sourcePaneId);
  if (!rest) return root;
  if (!findPane(rest, targetPaneId)) return root;
  const direction: SplitDirection = side === "left" || side === "right" ? "row" : "col";
  const position = side === "left" || side === "top" ? "before" : "after";
  return splitPaneWith(rest, targetPaneId, position, direction, source);
}

/** Swap the contents of two panes (drag onto another pane's center). */
export function swapPaneSessions(
  root: LayoutNode,
  aPaneId: string,
  bPaneId: string,
): LayoutNode {
  const a = findPane(root, aPaneId);
  const b = findPane(root, bPaneId);
  if (!a || !b || aPaneId === bPaneId) return root;
  return mapPanes(root, (pane) => {
    if (pane.id === aPaneId) return { ...pane, session: b.session };
    if (pane.id === bPaneId) return { ...pane, session: a.session };
    return pane;
  });
}

/* ------------------------------------------------------------------ */
/* Geometry: flatten the tree into absolutely positioned rectangles (rendering and hit testing share one coordinate set) */
/* ------------------------------------------------------------------ */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PaneRect {
  pane: PaneNode;
  rect: Rect;
}

export interface DividerRect {
  branchId: string;
  direction: SplitDirection;
  /** The branch's current first share (divider aria-valuenow / keyboard adjustment). */
  ratio: number;
  /** Rectangle of the divider's branch (converts pixels to ratio while dragging). */
  branchRect: Rect;
  /** Zero-thickness divider position; rendering centers the line along its direction. */
  rect: Rect;
}

const UNIT_RECT: Rect = { x: 0, y: 0, w: 1, h: 1 };

/**
 * Tree → list of rectangles. Split panes render flat and absolutely positioned (not as nested flex), so adding/removing
 * panes only changes coordinates, not the component tree: existing panes are never unmounted, scroll position and input state survive.
 */
export function layoutGeometry(
  root: LayoutNode,
  rect: Rect = UNIT_RECT,
): { panes: PaneRect[]; dividers: DividerRect[] } {
  const panes: PaneRect[] = [];
  const dividers: DividerRect[] = [];
  const walk = (node: LayoutNode, box: Rect) => {
    if (node.kind === "pane") {
      panes.push({ pane: node, rect: box });
      return;
    }
    if (node.direction === "row") {
      const firstW = box.w * node.ratio;
      walk(node.first, { x: box.x, y: box.y, w: firstW, h: box.h });
      walk(node.second, {
        x: box.x + firstW,
        y: box.y,
        w: box.w - firstW,
        h: box.h,
      });
      dividers.push({
        branchId: node.id,
        direction: "row",
        ratio: node.ratio,
        branchRect: box,
        rect: { x: box.x + firstW, y: box.y, w: 0, h: box.h },
      });
      return;
    }
    const firstH = box.h * node.ratio;
    walk(node.first, { x: box.x, y: box.y, w: box.w, h: firstH });
    walk(node.second, {
      x: box.x,
      y: box.y + firstH,
      w: box.w,
      h: box.h - firstH,
    });
    dividers.push({
      branchId: node.id,
      direction: "col",
      ratio: node.ratio,
      branchRect: box,
      rect: { x: box.x, y: box.y + firstH, w: box.w, h: 0 },
    });
  };
  walk(root, rect);
  return { panes, dividers };
}

/** Edge band width: 28% of the pane, clamped to 28-110px, so small panes are not all edge band. */
export function edgeBand(size: number): number {
  return Math.max(28, Math.min(110, size * 0.28));
}

/** Pointer coordinates → drop zone. Rectangle and coordinates share one coordinate system (client pixels). */
export function dropZoneAt(rect: Rect, x: number, y: number): DropZone {
  const bx = edgeBand(rect.w);
  const by = edgeBand(rect.h);
  const left = x - rect.x;
  const right = rect.x + rect.w - x;
  const top = y - rect.y;
  const bottom = rect.y + rect.h - y;
  const minX = Math.min(left, right);
  const minY = Math.min(top, bottom);
  // Compare vertically first: otherwise in narrow panes "top/bottom" would stay shadowed by "left/right".
  if (minY <= minX) {
    if (minY > by) return "center";
    return top <= bottom ? "top" : "bottom";
  }
  if (minX > bx) return "center";
  return left <= right ? "left" : "right";
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

const MAX_PERSISTED_PANES = 12;

function isSession(value: unknown): value is ActiveSession {
  const session = value as ActiveSession;
  return (
    !!session &&
    typeof session === "object" &&
    typeof session.engine === "string" &&
    typeof session.workspacePath === "string" &&
    (session.sessionId === null || typeof session.sessionId === "string")
  );
}

function parseNode(raw: unknown): LayoutNode | null {
  if (!raw || typeof raw !== "object") return null;
  const node = raw as {
    kind?: unknown;
    session?: unknown;
    first?: unknown;
    second?: unknown;
    direction?: unknown;
    ratio?: unknown;
  };
  if (node.kind === "pane") {
    if (node.session !== null && !isSession(node.session)) return null;
    // Ids are regenerated: persisted ids were only unique back then; on rebuild they line up with the runtime ones.
    return makePane(node.session ?? null);
  }
  if (node.kind === "split") {
    const first = parseNode(node.first);
    const second = parseNode(node.second);
    if (!first || !second) return null;
    const direction = node.direction === "col" ? "col" : "row";
    return makeBranch(direction, first, second, clampRatio(Number(node.ratio)));
  }
  return null;
}

export interface PersistedLayout {
  root: LayoutNode;
  focusedPaneId: string | null;
}

/** Read back a layout; an invalid structure, too many panes or a single pane all count as "no split". */
export function parsePersistedLayout(raw: unknown): PersistedLayout | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as { root?: unknown; focusedPaneId?: unknown };
  const root = parseNode(record.root);
  if (!root || root.kind === "pane") return null;
  const panes = listPanes(root);
  if (panes.length < 2 || panes.length > MAX_PERSISTED_PANES) return null;
  return { root, focusedPaneId: resolveFocusedPaneId(panes, record.focusedPaneId) };
}

/** The persisted focus only keeps an id that "really exists" (the user may have reordered things since). */
function resolveFocusedPaneId(panes: PaneNode[], value: unknown): string | null {
  if (typeof value !== "string") return null;
  return panes.some((pane) => pane.id === value)
    ? value
    : (panes[0]?.id ?? null);
}

export function serializeLayout(root: LayoutNode, focusedPaneId: string | null) {
  return JSON.stringify({ root, focusedPaneId });
}
