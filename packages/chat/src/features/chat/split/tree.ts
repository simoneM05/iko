import { sessionKey, type ActiveSession } from "../store/persistence";

/**
 * Layout tree of the chat area (CONTEXT.md: Pane, Tab, Active pane, Pinned tab).
 *
 * Leaf = one pane with its row of tabs; branch = one split, `ratio` is the
 * share taken by `first`. A pane always holds at least one tab: a pane with no
 * tabs does not exist (the layout ops in `panes.ts` remove it). The tree is
 * plain data and every function here is an immutable transform, so the store
 * can compare references and tests stay easy.
 *
 * Convention: `row` is a left/right split (first on the left), `col` is a
 * top/bottom split (first on top).
 */

export type SplitDirection = "row" | "col";

/** Drop zone: each of the four edges carves out a split band, the center adds the item as a tab. */
export type DropZone = "left" | "right" | "top" | "bottom" | "center";

/** With no tab open there is no pane node: the welcome view registers its composer under this id. */
export const SOLO_PANE_ID = "solo";

/** What a tab stands for: one conversation, one file, or one terminal moved here from its panel. */
export type TabItem =
  | { kind: "chat"; session: ActiveSession }
  | { kind: "file"; path: string }
  | { kind: "terminal"; id: string; workspacePath: string };

export interface PaneNode {
  kind: "pane";
  id: string;
  /** Visual order; pinned tabs always come first. Never empty. */
  tabs: TabItem[];
  /** Key of the tab shown in the pane; always one of `tabs`. */
  activeKey: string;
  /** Keys of the pinned tabs (a subset of `tabs`). */
  pinned: string[];
  /** Keys by last use, most recent first (Ctrl+Tab order). */
  recent: string[];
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
/** Technical ceiling on the number of panes (#83 decision 10). */
export const MAX_PANES = 12;

export function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));
}

export const FILE_KEY_PREFIX = "file:";
export const TERMINAL_KEY_PREFIX = "terminal:";

/** One key per conversation, file or terminal: the "never two tabs of the same item" rule compares these. */
export function itemKey(item: TabItem): string {
  switch (item.kind) {
    case "chat":
      return sessionKey(item.session.engine, item.session.sessionId, item.session.workspacePath);
    case "file":
      return FILE_KEY_PREFIX + item.path;
    case "terminal":
      return TERMINAL_KEY_PREFIX + item.id;
  }
}

export function chatItem(session: ActiveSession): TabItem {
  return { kind: "chat", session };
}

export function fileItem(path: string): TabItem {
  return { kind: "file", path };
}

export function terminalItem(id: string, workspacePath: string): TabItem {
  return { kind: "terminal", id, workspacePath };
}

let idCounter = 0;

/** Node ids are only used at runtime for keys / lookup; they carry no persistence meaning. */
export function nextNodeId(prefix: "pane" | "split"): string {
  idCounter += 1;
  return `${prefix}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** A pane from one session (the common case) or a list of tabs; the first tab is shown. */
export function makePane(
  content: ActiveSession | TabItem | TabItem[],
  id = nextNodeId("pane"),
): PaneNode {
  const tabs = Array.isArray(content)
    ? content
    : "kind" in content
      ? [content]
      : [chatItem(content)];
  if (tabs.length === 0) throw new Error("a pane needs at least one tab");
  const activeKey = itemKey(tabs[0]);
  return { kind: "pane", id, tabs, activeKey, pinned: [], recent: [activeKey] };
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

/** The tab shown in a pane. */
export function activeItem(pane: PaneNode): TabItem {
  return pane.tabs.find((tab) => itemKey(tab) === pane.activeKey) ?? pane.tabs[0];
}

/** The conversation a pane shows; null when its active tab is a file or a terminal. */
export function activeSessionOf(pane: PaneNode | null | undefined): ActiveSession | null {
  if (!pane) return null;
  const item = activeItem(pane);
  return item.kind === "chat" ? item.session : null;
}

/** The conversation a pane last showed (the active one, or the most recent chat tab behind another). */
export function lastSessionOf(pane: PaneNode): ActiveSession | null {
  for (const key of [pane.activeKey, ...pane.recent]) {
    const item = pane.tabs.find((tab) => itemKey(tab) === key);
    if (item?.kind === "chat") return item.session;
  }
  const chat = pane.tabs.find((tab) => tab.kind === "chat");
  return chat?.kind === "chat" ? chat.session : null;
}

/** Map over panes: when `fn` returns the same reference no new tree is built (the store relies on reference equality to bail out). */
export function mapPanes(root: LayoutNode, fn: (pane: PaneNode) => PaneNode): LayoutNode {
  if (root.kind === "pane") return fn(root);
  const first = mapPanes(root.first, fn);
  const second = mapPanes(root.second, fn);
  if (first === root.first && second === root.second) return root;
  return { ...root, first, second };
}

export function setBranchRatio(root: LayoutNode, branchId: string, ratio: number): LayoutNode {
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

/** Remove a pane and collapse its parent branch (the space goes to its neighbors); null when the tree is empty. */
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

/* ------------------------------------------------------------------ */
/* Geometry: flatten the tree into rectangles (rendering and hit testing share one coordinate set) */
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
 * Tree → list of rectangles. Panes render flat and absolutely positioned (not as nested flex), so adding/removing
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
      walk(node.second, { x: box.x + firstW, y: box.y, w: box.w - firstW, h: box.h });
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
    walk(node.second, { x: box.x, y: box.y + firstH, w: box.w, h: box.h - firstH });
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

/** Smallest readable pane, in pixels: a split that would make a pane smaller is refused (#83 decision 10). */
export const MIN_PANE_WIDTH = 320;
export const MIN_PANE_HEIGHT = 200;

/**
 * Whether `paneId` can be halved in `direction` inside a container of `size`
 * pixels without either half dropping below the minimum readable size, and
 * without going past MAX_PANES. An unknown size (not measured yet) only checks
 * the ceiling.
 */
export function canSplitPane(
  root: LayoutNode | null,
  paneId: string,
  direction: SplitDirection,
  size: { w: number; h: number } | null,
): boolean {
  if (!root) return true;
  const { panes } = layoutGeometry(root);
  if (panes.length >= MAX_PANES) return false;
  const target = panes.find((entry) => entry.pane.id === paneId);
  if (!target) return false;
  if (!size || !(size.w > 0) || !(size.h > 0)) return true;
  return direction === "row"
    ? (target.rect.w * size.w) / 2 >= MIN_PANE_WIDTH
    : (target.rect.h * size.h) / 2 >= MIN_PANE_HEIGHT;
}

/** The pane next to `paneId` on one side (Ctrl+Alt+arrows), picked by geometry: the nearest pane on that side that overlaps it. */
export function neighborPane(
  root: LayoutNode | null,
  paneId: string,
  side: "left" | "right" | "top" | "bottom",
): string | null {
  if (!root) return null;
  const { panes } = layoutGeometry(root);
  const from = panes.find((entry) => entry.pane.id === paneId);
  if (!from) return null;
  const eps = 1e-6;
  const a = from.rect;
  let best: { id: string; distance: number; overlap: number } | null = null;
  for (const { pane, rect: b } of panes) {
    if (pane.id === paneId) continue;
    let distance: number;
    let overlap: number;
    if (side === "left" || side === "right") {
      distance = side === "left" ? a.x - (b.x + b.w) : b.x - (a.x + a.w);
      overlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    } else {
      distance = side === "top" ? a.y - (b.y + b.h) : b.y - (a.y + a.h);
      overlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    }
    if (distance < -eps || overlap <= eps) continue;
    if (
      !best ||
      distance < best.distance - eps ||
      (Math.abs(distance - best.distance) <= eps && overlap > best.overlap)
    ) {
      best = { id: pane.id, distance, overlap };
    }
  }
  return best?.id ?? null;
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
