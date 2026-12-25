import {
  findPane,
  itemKey,
  listPanes,
  makePane,
  mapPanes,
  MAX_PANES,
  neighborPane,
  removePane,
  splitPaneWith,
  type DropZone,
  type LayoutNode,
  type PaneNode,
  type SplitDirection,
  type TabItem,
} from "./tree";

/**
 * Panes and tabs as pure data (#83, CONTEXT.md). Every function takes a
 * layout and returns a new one; nothing here touches a store, so the rules
 * can be checked with property tests (`panes.test.ts`). The rules:
 *
 * - a conversation or file is in at most one tab across all panes;
 * - a pane holds at least one tab: closing its last tab closes the pane;
 * - exactly one pane is active whenever a pane exists;
 * - a plain open never replaces a pinned tab, nor a terminal (its program would end);
 * - pinned tabs sit at the start of their row;
 * - at most MAX_PANES panes.
 *
 * Operations that take tabs out of the layout report them in `removed`: the
 * caller closes them in their own store (closing never stops a response).
 */

export interface Layout {
  root: LayoutNode | null;
  activePaneId: string | null;
}

export const EMPTY_LAYOUT: Layout = { root: null, activePaneId: null };

export interface LayoutChange {
  layout: Layout;
  /** Items no longer in any tab. */
  removed: TabItem[];
}

/**
 * How an item opens (Obsidian style, #83 decision 1):
 * - `replace` (plain click): takes the place of the active tab of the active pane, unless that tab is pinned or a terminal;
 * - `tab` (Ctrl+click, middle click, new conversation): a new tab next to the active one;
 * - `beside` (Ctrl+Alt+click, "Open beside"): a new pane to the right of the active one.
 * In every mode an item already open somewhere is shown where it is, never duplicated.
 */
export type OpenMode = "replace" | "tab" | "beside";

/** Whether a pane may be halved (minimum readable size, measured by the view). */
export type CanSplit = (root: LayoutNode, paneId: string, direction: SplitDirection) => boolean;

const ALWAYS: CanSplit = () => true;

export interface TabLocation {
  pane: PaneNode;
  index: number;
  item: TabItem;
}

export function locate(layout: Layout, key: string): TabLocation | null {
  for (const pane of listPanes(layout.root)) {
    const index = pane.tabs.findIndex((tab) => itemKey(tab) === key);
    if (index >= 0) return { pane, index, item: pane.tabs[index] };
  }
  return null;
}

export function activePane(layout: Layout): PaneNode | null {
  return (
    (layout.activePaneId ? findPane(layout.root, layout.activePaneId) : null) ??
    listPanes(layout.root)[0] ??
    null
  );
}

/** Key of the tab shown in the active pane. */
export function activeKey(layout: Layout): string | null {
  return activePane(layout)?.activeKey ?? null;
}

export function allItems(layout: Layout): TabItem[] {
  return listPanes(layout.root).flatMap((pane) => pane.tabs);
}

/* ------------------------------------------------------------------ */
/* Pane helpers                                                        */
/* ------------------------------------------------------------------ */

/** Rebuild a pane around a new tab list, keeping every pane rule:
 * pinned first, pinned/recent subsets of the tabs, a valid active key.
 * Returns null when no tab is left. */
function rebuild(
  pane: PaneNode,
  tabs: TabItem[],
  activeKey: string,
  pinned: string[] = pane.pinned,
  recent: string[] = pane.recent,
): PaneNode | null {
  if (tabs.length === 0) return null;
  const keys = tabs.map(itemKey);
  const keySet = new Set(keys);
  const pinnedSet = new Set(pinned.filter((key) => keySet.has(key)));
  const ordered = [
    ...tabs.filter((tab) => pinnedSet.has(itemKey(tab))),
    ...tabs.filter((tab) => !pinnedSet.has(itemKey(tab))),
  ];
  const orderedKeys = ordered.map(itemKey);
  const active = keySet.has(activeKey) ? activeKey : orderedKeys[0];
  const seen = new Set<string>();
  const nextRecent: string[] = [];
  for (const key of [active, ...recent, ...orderedKeys]) {
    if (!keySet.has(key) || seen.has(key)) continue;
    seen.add(key);
    nextRecent.push(key);
  }
  return {
    ...pane,
    tabs: ordered,
    activeKey: active,
    pinned: orderedKeys.filter((key) => pinnedSet.has(key)),
    recent: nextRecent,
  };
}

function replacePane(root: LayoutNode, paneId: string, next: PaneNode): LayoutNode {
  return mapPanes(root, (pane) => (pane.id === paneId ? next : pane));
}

/** Put `next` in place of the pane `paneId` (null = remove the pane); keeps the active pane valid. */
function commitPane(layout: Layout, paneId: string, next: PaneNode | null, focus?: string | null): Layout {
  if (!layout.root) return layout;
  if (next) {
    const root = replacePane(layout.root, paneId, next);
    return withActivePane({ root, activePaneId: layout.activePaneId }, focus ?? layout.activePaneId);
  }
  const before = listPanes(layout.root);
  const at = before.findIndex((pane) => pane.id === paneId);
  const root = removePane(layout.root, paneId);
  if (!root) return EMPTY_LAYOUT;
  const after = listPanes(root);
  let activePaneId = focus ?? layout.activePaneId;
  if (!activePaneId || !after.some((pane) => pane.id === activePaneId)) {
    // The closed pane was active: its space goes to its neighbours, the focus to the one that took its place.
    activePaneId = after[Math.min(Math.max(at, 0), after.length - 1)].id;
  }
  return { root, activePaneId };
}

function withActivePane(layout: Layout, paneId: string | null): Layout {
  const panes = listPanes(layout.root);
  if (panes.length === 0) return EMPTY_LAYOUT;
  const id = paneId && panes.some((pane) => pane.id === paneId) ? paneId : panes[0].id;
  return id === layout.activePaneId ? layout : { root: layout.root, activePaneId: id };
}

function touch(pane: PaneNode, key: string): PaneNode {
  if (pane.activeKey === key && pane.recent[0] === key) return pane;
  return rebuild(pane, pane.tabs, key, pane.pinned, [key, ...pane.recent]) ?? pane;
}

/** Where a new unpinned tab goes: right after the active tab, never inside the pinned block. */
function insertIndex(pane: PaneNode): number {
  const at = pane.tabs.findIndex((tab) => itemKey(tab) === pane.activeKey);
  return Math.max(at + 1, pane.pinned.length);
}

/* ------------------------------------------------------------------ */
/* Operations                                                          */
/* ------------------------------------------------------------------ */

/** Show the tab of `key` (in whatever pane holds it) and make its pane active. */
export function activate(layout: Layout, key: string): Layout {
  const found = locate(layout, key);
  if (!found || !layout.root) return layout;
  const pane = touch(found.pane, key);
  const root = pane === found.pane ? layout.root : replacePane(layout.root, pane.id, pane);
  if (root === layout.root && layout.activePaneId === pane.id) return layout;
  return { root, activePaneId: pane.id };
}

export function activatePane(layout: Layout, paneId: string): Layout {
  if (!findPane(layout.root, paneId) || layout.activePaneId === paneId) return layout;
  return { root: layout.root, activePaneId: paneId };
}

/** Swap the stored item for a fresher copy with the same key (a session's per-tab model, a scan-corrected path). */
export function refreshItem(layout: Layout, item: TabItem): Layout {
  const key = itemKey(item);
  const found = locate(layout, key);
  if (!found || found.item === item || !layout.root) return layout;
  const tabs = found.pane.tabs.map((tab, i) => (i === found.index ? item : tab));
  return { ...layout, root: replacePane(layout.root, found.pane.id, { ...found.pane, tabs }) };
}

export function open(
  layout: Layout,
  item: TabItem,
  mode: OpenMode,
  canSplit: CanSplit = ALWAYS,
): LayoutChange {
  const key = itemKey(item);
  if (locate(layout, key)) {
    const fresh = refreshItem(layout, item);
    if (mode === "beside") {
      const target = activePane(fresh);
      if (target && !target.tabs.some((tab) => itemKey(tab) === key)) {
        return place(fresh, item, target.id, "right", canSplit);
      }
    }
    return { layout: activate(fresh, key), removed: [] };
  }
  const pane = activePane(layout);
  if (!layout.root || !pane) {
    const created = makePane(item);
    return { layout: { root: created, activePaneId: created.id }, removed: [] };
  }
  if (mode === "beside" && canSplit(layout.root, pane.id, "row")) {
    const created = makePane(item);
    return {
      layout: { root: splitPaneWith(layout.root, pane.id, "after", "row", created), activePaneId: created.id },
      removed: [],
    };
  }
  const index = pane.tabs.findIndex((tab) => itemKey(tab) === pane.activeKey);
  const replaceable = index >= 0 && !pane.pinned.includes(pane.activeKey) && pane.tabs[index].kind !== "terminal";
  if (mode === "replace" && replaceable) {
    const replaced = pane.tabs[index];
    const tabs = pane.tabs.map((tab, i) => (i === index ? item : tab));
    const recent = [key, ...pane.recent.filter((k) => k !== pane.activeKey)];
    const next = rebuild(pane, tabs, key, pane.pinned, recent);
    return { layout: commitPane(layout, pane.id, next, pane.id), removed: [replaced] };
  }
  const tabs = [...pane.tabs];
  tabs.splice(insertIndex(pane), 0, item);
  const next = rebuild(pane, tabs, key, pane.pinned, [key, ...pane.recent]);
  return { layout: commitPane(layout, pane.id, next, pane.id), removed: [] };
}

/** An item open elsewhere (a restored tab list, a tab opened by another part of the app) joins the active pane without being shown. */
export function adopt(layout: Layout, item: TabItem): Layout {
  if (locate(layout, itemKey(item))) return layout;
  const pane = activePane(layout);
  if (!layout.root || !pane) {
    const created = makePane(item);
    return { root: created, activePaneId: created.id };
  }
  const next = rebuild(pane, [...pane.tabs, item], pane.activeKey);
  return commitPane(layout, pane.id, next);
}

/** Take one tab out of the layout. The pane shows its most recently used tab next; an emptied pane closes. */
export function close(layout: Layout, key: string): LayoutChange {
  const found = locate(layout, key);
  if (!found) return { layout, removed: [] };
  const pane = found.pane;
  const tabs = pane.tabs.filter((_, i) => i !== found.index);
  const recent = pane.recent.filter((k) => k !== key);
  const nextActive = pane.activeKey === key ? (recent[0] ?? "") : pane.activeKey;
  const next = rebuild(pane, tabs, nextActive, pane.pinned, recent);
  return { layout: commitPane(layout, pane.id, next), removed: [found.item] };
}

/** "Close pane": all its tabs go, pinned ones included (the view asks first when there are pinned tabs). */
export function closePane(layout: Layout, paneId: string): LayoutChange {
  const pane = findPane(layout.root, paneId);
  if (!pane) return { layout, removed: [] };
  return { layout: commitPane(layout, paneId, null), removed: pane.tabs };
}

/** "Close others": every other tab of the pane except the pinned ones. */
export function closeOthers(layout: Layout, paneId: string, keepKey: string): LayoutChange {
  const pane = findPane(layout.root, paneId);
  if (!pane || !pane.tabs.some((tab) => itemKey(tab) === keepKey)) return { layout, removed: [] };
  const keep = (tab: TabItem) => itemKey(tab) === keepKey || pane.pinned.includes(itemKey(tab));
  const removed = pane.tabs.filter((tab) => !keep(tab));
  if (removed.length === 0) return { layout: activate(layout, keepKey), removed };
  const next = rebuild(pane, pane.tabs.filter(keep), keepKey, pane.pinned, [keepKey, ...pane.recent]);
  return { layout: commitPane(layout, paneId, next, paneId), removed };
}

export function setPinned(layout: Layout, key: string, pinned: boolean): Layout {
  const found = locate(layout, key);
  if (!found || !layout.root) return layout;
  const pane = found.pane;
  if (pane.pinned.includes(key) === pinned) return layout;
  // A newly pinned tab joins the end of the pinned block; an unpinned one leads the rest.
  const others = pane.tabs.filter((_, i) => i !== found.index);
  const pinnedTabs = others.filter((tab) => pane.pinned.includes(itemKey(tab)));
  const rest = others.filter((tab) => !pane.pinned.includes(itemKey(tab)));
  const tabs = [...pinnedTabs, found.item, ...rest];
  const nextPinned = pinned ? [...pane.pinned, key] : pane.pinned.filter((k) => k !== key);
  const next = rebuild(pane, tabs, pane.activeKey, nextPinned, pane.recent);
  return commitPane(layout, pane.id, next);
}

/**
 * Drag inside or across rows: put the tab of `key` at `index` of `targetPaneId`'s row
 * (the index counts the target row without the moved tab). A pinned tab stays in the
 * pinned block, an unpinned one after it. The source pane closes when it empties.
 */
export function moveTab(layout: Layout, key: string, targetPaneId: string, index: number): Layout {
  const found = locate(layout, key);
  const target = findPane(layout.root, targetPaneId);
  if (!found || !target || !layout.root) return layout;
  const pinned = found.pane.pinned.includes(key);
  const base = target.tabs.filter((tab) => itemKey(tab) !== key);
  const pinnedCount = base.filter((tab) => target.pinned.includes(itemKey(tab))).length;
  const lo = pinned ? 0 : pinnedCount;
  const hi = pinned ? pinnedCount : base.length;
  const at = Math.min(hi, Math.max(lo, Number.isFinite(index) ? Math.trunc(index) : hi));
  const tabs = [...base];
  tabs.splice(at, 0, found.item);
  const targetPinned = pinned ? [...target.pinned.filter((k) => k !== key), key] : target.pinned;
  if (found.pane.id === targetPaneId) {
    const next = rebuild(target, tabs, key, targetPinned, [key, ...target.recent]);
    return commitPane(layout, targetPaneId, next, targetPaneId);
  }
  const without = close(layout, key).layout;
  const stillThere = findPane(without.root, targetPaneId);
  if (!stillThere || !without.root) return layout;
  const next = rebuild(stillThere, tabs, key, targetPinned, [key, ...stillThere.recent]);
  return commitPane(without, targetPaneId, next, targetPaneId);
}

/**
 * Drop of an item (a dragged tab or a sidebar conversation) on a pane:
 * center = add it as a tab there, an edge = split that side with the item.
 * An item already open moves; it is never duplicated.
 */
export function place(
  layout: Layout,
  item: TabItem,
  targetPaneId: string,
  zone: DropZone,
  canSplit: CanSplit = ALWAYS,
): LayoutChange {
  const key = itemKey(item);
  const target = findPane(layout.root, targetPaneId);
  if (!layout.root || !target) {
    // Nothing open yet: the item becomes the first pane wherever it was dropped.
    if (layout.root) return { layout, removed: [] };
    return open(layout, item, "tab");
  }
  const found = locate(layout, key);
  if (zone === "center") {
    if (found) return { layout: moveTab(layout, key, targetPaneId, Infinity), removed: [] };
    const tabs = [...target.tabs];
    tabs.splice(insertIndex(target), 0, item);
    const next = rebuild(target, tabs, key, target.pinned, [key, ...target.recent]);
    return { layout: commitPane(layout, targetPaneId, next, targetPaneId), removed: [] };
  }
  const direction: SplitDirection = zone === "left" || zone === "right" ? "row" : "col";
  const position = zone === "left" || zone === "top" ? "before" : "after";
  // The only tab of the target pane, dropped on its own edge: nothing to split off.
  if (found && found.pane.id === targetPaneId && target.tabs.length === 1) {
    return { layout: activate(layout, key), removed: [] };
  }
  if (!canSplit(layout.root, targetPaneId, direction)) {
    return place(layout, item, targetPaneId, "center", canSplit);
  }
  const without = found ? close(layout, key).layout : layout;
  if (!without.root || !findPane(without.root, targetPaneId)) return { layout, removed: [] };
  const created = makePane(item);
  if (found && found.pane.pinned.includes(key)) created.pinned = [key];
  return {
    layout: { root: splitPaneWith(without.root, targetPaneId, position, direction, created), activePaneId: created.id },
    removed: [],
  };
}

/** Swap an item for another under a new key (a draft that got its real session id). If the new key is already open elsewhere, the old tab just goes. */
export function rekey(layout: Layout, oldKey: string, item: TabItem): Layout {
  const newKey = itemKey(item);
  if (oldKey === newKey) return refreshItem(layout, item);
  const found = locate(layout, oldKey);
  if (!found || !layout.root) return layout;
  if (locate(layout, newKey)) return close(layout, oldKey).layout;
  const pane = found.pane;
  const swap = (key: string) => (key === oldKey ? newKey : key);
  const tabs = pane.tabs.map((tab, i) => (i === found.index ? item : tab));
  const next = rebuild(pane, tabs, swap(pane.activeKey), pane.pinned.map(swap), pane.recent.map(swap));
  return commitPane(layout, pane.id, next);
}

/** Keep only the items `keep` accepts (closed or deleted conversations, files gone): their tabs go in silence, emptied panes close. */
export function retain(layout: Layout, keep: (item: TabItem) => boolean): LayoutChange {
  let next = layout;
  const removed: TabItem[] = [];
  for (const item of allItems(layout)) {
    if (keep(item)) continue;
    const change = close(next, itemKey(item));
    next = change.layout;
    removed.push(...change.removed);
  }
  return { layout: next, removed };
}

/** Split `paneId` and put `item` in the new pane (the split buttons, Ctrl+\). Refused past the size or count limits. */
export function split(
  layout: Layout,
  paneId: string,
  direction: SplitDirection,
  item: TabItem,
  canSplit: CanSplit = ALWAYS,
): LayoutChange {
  if (!layout.root || !findPane(layout.root, paneId) || !canSplit(layout.root, paneId, direction)) {
    return { layout, removed: [] };
  }
  return place(layout, item, paneId, direction === "row" ? "right" : "bottom", canSplit);
}

/** "Unsplit": every tab joins the active pane, which takes the whole area; nothing closes. */
export function mergeAll(layout: Layout): Layout {
  const pane = activePane(layout);
  const panes = listPanes(layout.root);
  if (!pane || panes.length < 2) return layout;
  const tabs = [...pane.tabs, ...panes.filter((p) => p.id !== pane.id).flatMap((p) => p.tabs)];
  const pinned = panes.flatMap((p) => p.pinned);
  const merged = rebuild(pane, tabs, pane.activeKey, pinned, pane.recent);
  return merged ? { root: merged, activePaneId: merged.id } : layout;
}

/** Ctrl+Tab order: the active pane's tabs by last use. */
export function recentKeys(layout: Layout): string[] {
  return activePane(layout)?.recent ?? [];
}

/** Ctrl+PgUp / PgDn: the tab `step` places away in the active pane, wrapping around. */
export function stepByPosition(layout: Layout, step: number): Layout {
  const pane = activePane(layout);
  if (!pane || pane.tabs.length < 2) return layout;
  const at = pane.tabs.findIndex((tab) => itemKey(tab) === pane.activeKey);
  const n = pane.tabs.length;
  return activate(layout, itemKey(pane.tabs[(((at + step) % n) + n) % n]));
}

/** Alt+1…9: tab N of the active pane; 9 is always the last one. */
export function activateIndex(layout: Layout, n: number): Layout {
  const pane = activePane(layout);
  if (!pane) return layout;
  const tab = n >= 9 ? pane.tabs[pane.tabs.length - 1] : pane.tabs[n - 1];
  return tab ? activate(layout, itemKey(tab)) : layout;
}

/** Ctrl+1…9: pane N in reading order. */
export function activatePaneIndex(layout: Layout, n: number): Layout {
  const pane = listPanes(layout.root)[n - 1];
  return pane ? activatePane(layout, pane.id) : layout;
}

/** Ctrl+Alt+arrows: move the active tab to the pane on that side; with no pane there, split that side (when the pane keeps another tab). */
export function moveToSide(
  layout: Layout,
  side: Exclude<DropZone, "center">,
  canSplit: CanSplit = ALWAYS,
): Layout {
  const pane = activePane(layout);
  if (!pane || !layout.root) return layout;
  const neighbor = neighborPane(layout.root, pane.id, side);
  if (neighbor) return moveTab(layout, pane.activeKey, neighbor, Infinity);
  if (pane.tabs.length < 2) return layout;
  return place(layout, activeItemOf(pane), pane.id, side, canSplit).layout;
}

function activeItemOf(pane: PaneNode): TabItem {
  return pane.tabs.find((tab) => itemKey(tab) === pane.activeKey) ?? pane.tabs[0];
}

/* ------------------------------------------------------------------ */
/* Checks                                                              */
/* ------------------------------------------------------------------ */

/** Every broken rule of a layout, as text (empty = all rules hold). Used by tests and by the persistence reader. */
export function layoutProblems(layout: Layout): string[] {
  const problems: string[] = [];
  const panes = listPanes(layout.root);
  if (!layout.root) {
    if (layout.activePaneId !== null) problems.push("active pane without panes");
    return problems;
  }
  if (panes.length > MAX_PANES) problems.push(`${panes.length} panes`);
  if (!panes.some((pane) => pane.id === layout.activePaneId)) problems.push("no active pane");
  const seen = new Set<string>();
  for (const pane of panes) {
    if (pane.tabs.length === 0) problems.push(`empty pane ${pane.id}`);
    const keys = pane.tabs.map(itemKey);
    for (const key of keys) {
      if (seen.has(key)) problems.push(`duplicate ${key}`);
      seen.add(key);
    }
    if (!keys.includes(pane.activeKey)) problems.push(`active tab missing in ${pane.id}`);
    if (pane.pinned.some((key) => !keys.includes(key))) problems.push(`stray pin in ${pane.id}`);
    const firstUnpinned = keys.findIndex((key) => !pane.pinned.includes(key));
    if (firstUnpinned >= 0 && keys.slice(firstUnpinned).some((key) => pane.pinned.includes(key))) {
      problems.push(`pinned tab after unpinned in ${pane.id}`);
    }
    if (pane.recent.length !== keys.length || pane.recent.some((key) => !keys.includes(key))) {
      problems.push(`recent list out of step in ${pane.id}`);
    }
  }
  return problems;
}
