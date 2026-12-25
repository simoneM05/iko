import type { ActiveSession } from "../store/persistence";
import { EMPTY_LAYOUT, layoutProblems, type Layout } from "./panes";
import {
  clampRatio,
  itemKey,
  listPanes,
  makeBranch,
  MAX_PANES,
  nextNodeId,
  type LayoutNode,
  type PaneNode,
  type TabItem,
} from "./tree";

/**
 * Saved layout (#84 "Riavvio"): panes, ratios, each pane's tabs (order,
 * pinned, active) and the active pane.
 *
 * `thock.splitLayout:v2` replaces v1, where a pane held one conversation (or
 * none). A v1 value is migrated once: every pane with a conversation becomes a
 * pane with that one tab, empty panes go. Anything unreadable is dropped
 * whole, never half-applied.
 *
 * Terminals are not saved: their programs end with the app.
 */

export const SPLIT_LAYOUT_KEY = "thock.splitLayout:v2";
export const LEGACY_SPLIT_LAYOUT_KEY = "thock.splitLayout:v1";

interface SavedPane {
  kind: "pane";
  tabs: TabItem[];
  active: number;
  pinned: number[];
  /** True on the active pane (ids are runtime-only, so the flag travels with the pane). */
  focus?: true;
}

interface SavedBranch {
  kind: "split";
  direction: "row" | "col";
  ratio: number;
  first: SavedNode;
  second: SavedNode;
}

type SavedNode = SavedPane | SavedBranch;

function isSession(value: unknown): value is ActiveSession {
  const session = value as ActiveSession;
  return (
    !!session &&
    typeof session === "object" &&
    typeof session.engine === "string" &&
    session.engine.length > 0 &&
    typeof session.workspacePath === "string" &&
    (session.sessionId === null || typeof session.sessionId === "string")
  );
}

function cleanSession(session: ActiveSession): ActiveSession {
  const out: ActiveSession = {
    engine: session.engine,
    sessionId: session.sessionId,
    workspacePath: session.workspacePath,
  };
  if (typeof session.model === "string") out.model = session.model;
  if (typeof session.effort === "string") out.effort = session.effort;
  if (typeof session.provider === "string") out.provider = session.provider;
  return out;
}

function parseItem(raw: unknown): TabItem | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as { kind?: unknown; session?: unknown; path?: unknown };
  if (item.kind === "chat" && isSession(item.session)) return { kind: "chat", session: cleanSession(item.session) };
  if (item.kind === "file" && typeof item.path === "string" && item.path.length > 0) {
    return { kind: "file", path: item.path };
  }
  return null;
}

/** Ids are regenerated on read; `focus` marks the pane that was active. */
function parseNode(raw: unknown, depth: number, focus: { id: string | null }): LayoutNode | null {
  if (!raw || typeof raw !== "object" || depth > MAX_PANES) return null;
  const node = raw as Partial<SavedPane> & Partial<Omit<SavedBranch, "kind">> & { kind?: unknown };
  if (node.kind === "pane") {
    if (!Array.isArray(node.tabs)) return null;
    const tabs: TabItem[] = [];
    const pinned: string[] = [];
    const pinnedAt = new Set(Array.isArray(node.pinned) ? node.pinned : []);
    let activeKey: string | null = null;
    node.tabs.forEach((raw, i) => {
      const item = parseItem(raw);
      if (!item) return;
      tabs.push(item);
      if (pinnedAt.has(i)) pinned.push(itemKey(item));
      if (i === node.active) activeKey = itemKey(item);
    });
    if (tabs.length === 0) return null;
    const keys = tabs.map(itemKey);
    const active = activeKey ?? keys[0];
    const pane: PaneNode = {
      kind: "pane",
      id: nextNodeId("pane"),
      tabs,
      activeKey: active,
      pinned,
      recent: [active, ...keys.filter((key) => key !== active)],
    };
    if (node.focus === true) focus.id = pane.id;
    return pane;
  }
  if (node.kind === "split") {
    const first = parseNode(node.first, depth + 1, focus);
    const second = parseNode(node.second, depth + 1, focus);
    if (!first || !second) return first ?? second;
    return makeBranch(node.direction === "col" ? "col" : "row", first, second, clampRatio(Number(node.ratio)));
  }
  return null;
}

/** Fix what a hand-edited or older value might break (duplicates across panes, pins out of order) by dropping, never by guessing. */
function sanitize(layout: Layout): Layout | null {
  const seen = new Set<string>();
  const panes = listPanes(layout.root);
  if (panes.length === 0 || panes.length > MAX_PANES) return null;
  for (const pane of panes) {
    const tabs = pane.tabs.filter((tab) => {
      const key = itemKey(tab);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (tabs.length !== pane.tabs.length) return null;
  }
  return layoutProblems(layout).length === 0 ? layout : null;
}

/** Read a saved v2 value; null when there is nothing usable. */
export function parseSavedLayout(raw: unknown): Layout | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as { version?: unknown; root?: unknown };
  if (record.version !== 2) return null;
  const focus = { id: null as string | null };
  const root = parseNode(record.root, 0, focus);
  if (!root) return null;
  const panes = listPanes(root);
  return sanitize(normalizePins({ root, activePaneId: focus.id ?? panes[0]?.id ?? null }));
}

/** Pinned tabs lead their row: reorder a pane whose saved pins are out of place instead of refusing it. */
function normalizePins(layout: Layout): Layout {
  if (!layout.root) return layout;
  const fix = (node: LayoutNode): LayoutNode => {
    if (node.kind === "split") return { ...node, first: fix(node.first), second: fix(node.second) };
    const pinned = node.tabs.filter((tab) => node.pinned.includes(itemKey(tab)));
    const rest = node.tabs.filter((tab) => !node.pinned.includes(itemKey(tab)));
    const tabs = [...pinned, ...rest];
    return { ...node, tabs, pinned: tabs.slice(0, pinned.length).map(itemKey) };
  };
  return { ...layout, root: fix(layout.root) };
}

/** v1: `{ root, focusedPaneId }`, panes `{ kind: "pane", session }`. Panes without a conversation go. */
export function migrateV1Layout(raw: unknown): Layout | null {
  if (!raw || typeof raw !== "object") return null;
  const convert = (node: unknown, depth: number): SavedNode | null => {
    if (!node || typeof node !== "object" || depth > MAX_PANES) return null;
    const n = node as { kind?: unknown; session?: unknown; first?: unknown; second?: unknown; direction?: unknown; ratio?: unknown };
    if (n.kind === "pane") {
      return isSession(n.session) ? { kind: "pane", tabs: [{ kind: "chat", session: n.session }], active: 0, pinned: [] } : null;
    }
    if (n.kind === "split") {
      const first = convert(n.first, depth + 1);
      const second = convert(n.second, depth + 1);
      if (!first || !second) return first ?? second;
      return { kind: "split", direction: n.direction === "col" ? "col" : "row", ratio: Number(n.ratio), first, second };
    }
    return null;
  };
  const root = convert((raw as { root?: unknown }).root, 0);
  return root ? parseSavedLayout({ version: 2, root }) : null;
}

/** Null for a pane that holds only terminals: it is not there at the next start. */
function saveNode(node: LayoutNode, activePaneId: string | null): SavedNode | null {
  if (node.kind === "pane") {
    const tabs = node.tabs.filter((tab) => tab.kind !== "terminal");
    if (tabs.length === 0) return null;
    const keys = tabs.map(itemKey);
    // Behind a terminal, the tab used before it.
    const shown = [node.activeKey, ...node.recent].find((key) => keys.includes(key));
    const saved: SavedPane = {
      kind: "pane",
      tabs: tabs.map((tab) => (tab.kind === "chat" ? { kind: "chat", session: cleanSession(tab.session) } : tab)),
      active: Math.max(0, keys.indexOf(shown ?? "")),
      pinned: node.pinned.map((key) => keys.indexOf(key)).filter((i) => i >= 0),
    };
    if (node.id === activePaneId) saved.focus = true;
    return saved;
  }
  const first = saveNode(node.first, activePaneId);
  const second = saveNode(node.second, activePaneId);
  if (!first || !second) return first ?? second;
  return { kind: "split", direction: node.direction, ratio: node.ratio, first, second };
}

/** The saved form; null when nothing that lasts is open (the key is then removed). */
export function serializeLayout(layout: Layout): string | null {
  if (!layout.root) return null;
  const root = saveNode(layout.root, layout.activePaneId);
  return root && JSON.stringify({ version: 2, root });
}

export { EMPTY_LAYOUT };
