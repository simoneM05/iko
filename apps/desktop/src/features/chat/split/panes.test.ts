// @vitest-environment node
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as P from "@thock/chat/features/chat/split/panes";
import {
  chatItem,
  fileItem,
  itemKey,
  listPanes,
  MAX_PANES,
  type DropZone,
  type LayoutNode,
  type SplitDirection,
  type TabItem,
  terminalItem,
} from "@thock/chat/features/chat/split/tree";

/**
 * The rules of panes and tabs (#83, CONTEXT.md), checked against random
 * sequences of every layout operation:
 * - never two tabs of the same conversation, file or terminal;
 * - a plain open never replaces a pinned tab, nor a terminal;
 * - the last tab closed closes its pane (no empty pane exists);
 * - exactly one active pane whenever a pane exists;
 * - no tab is lost: what an operation takes out it reports in `removed`.
 */

const chat = (id: string | null, path = "/repo", engine = "claude") =>
  chatItem({ engine, sessionId: id, workspacePath: path });

const POOL: TabItem[] = [
  chat("a"),
  chat("b"),
  chat("c"),
  chat("d"),
  chat(null),
  chat(null, "/other"),
  chat("e", "/other", "codex"),
  fileItem("/repo/src/main.ts"),
  fileItem("/repo/README.md"),
  fileItem("/other/notes.md"),
  terminalItem("t1", "/repo"),
  terminalItem("t2", "/other"),
];
const KEYS = POOL.map(itemKey);

const keys = (layout: P.Layout) => P.allItems(layout).map(itemKey);
const pinnedKeys = (layout: P.Layout) => listPanes(layout.root).flatMap((pane) => pane.pinned);
const paneIdAt = (layout: P.Layout, i: number) => {
  const panes = listPanes(layout.root);
  return panes.length ? panes[i % panes.length].id : "none";
};

/** Refuses a split past four panes, so both the split and the fallback paths run. */
const someSplits: P.CanSplit = (root: LayoutNode) => listPanes(root).length < 4;

type Op =
  | { op: "open"; item: number; mode: P.OpenMode }
  | { op: "close"; key: number }
  | { op: "closePane"; pane: number }
  | { op: "closeOthers"; pane: number; key: number }
  | { op: "pin"; key: number; pinned: boolean }
  | { op: "move"; key: number; pane: number; index: number }
  | { op: "place"; item: number; pane: number; zone: DropZone }
  | { op: "split"; pane: number; direction: SplitDirection; item: number }
  | { op: "rekey"; from: number; to: number }
  | { op: "retain"; drop: number[] }
  | { op: "activate"; key: number }
  | { op: "activatePane"; pane: number }
  | { op: "step"; step: 1 | -1 }
  | { op: "index"; n: number }
  | { op: "paneIndex"; n: number }
  | { op: "side"; side: Exclude<DropZone, "center"> }
  | { op: "merge" }
  | { op: "adopt"; item: number };

const item = fc.nat({ max: POOL.length - 1 });
const pane = fc.nat({ max: 20 });
const zone = fc.constantFrom<DropZone>("left", "right", "top", "bottom", "center");
const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ op: fc.constant("open" as const), item, mode: fc.constantFrom<P.OpenMode>("replace", "tab", "beside") }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant("close" as const), key: item }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant("closePane" as const), pane }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant("closeOthers" as const), pane, key: item }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant("pin" as const), key: item, pinned: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant("move" as const), key: item, pane, index: fc.integer({ min: -2, max: 12 }) }) },
  { weight: 3, arbitrary: fc.record({ op: fc.constant("place" as const), item, pane, zone }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant("split" as const), pane, direction: fc.constantFrom<SplitDirection>("row", "col"), item }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant("rekey" as const), from: item, to: item }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant("retain" as const), drop: fc.array(item, { maxLength: 3 }) }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant("activate" as const), key: item }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant("activatePane" as const), pane }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant("step" as const), step: fc.constantFrom<1 | -1>(1, -1) }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant("index" as const), n: fc.integer({ min: 1, max: 9 }) }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant("paneIndex" as const), n: fc.integer({ min: 1, max: 9 }) }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant("side" as const), side: fc.constantFrom<Exclude<DropZone, "center">>("left", "right", "top", "bottom") }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant("merge" as const) }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant("adopt" as const), item }) },
);

function step(layout: P.Layout, op: Op): { next: P.Layout; removed: TabItem[]; added: TabItem[] } {
  const same = (next: P.Layout) => ({ next, removed: [], added: [] });
  switch (op.op) {
    case "open": {
      const change = P.open(layout, POOL[op.item], op.mode, someSplits);
      return { next: change.layout, removed: change.removed, added: [POOL[op.item]] };
    }
    case "close": {
      const change = P.close(layout, KEYS[op.key]);
      return { next: change.layout, removed: change.removed, added: [] };
    }
    case "closePane": {
      const change = P.closePane(layout, paneIdAt(layout, op.pane));
      return { next: change.layout, removed: change.removed, added: [] };
    }
    case "closeOthers": {
      const change = P.closeOthers(layout, paneIdAt(layout, op.pane), KEYS[op.key]);
      return { next: change.layout, removed: change.removed, added: [] };
    }
    case "pin":
      return same(P.setPinned(layout, KEYS[op.key], op.pinned));
    case "move":
      return same(P.moveTab(layout, KEYS[op.key], paneIdAt(layout, op.pane), op.index));
    case "place": {
      const change = P.place(layout, POOL[op.item], paneIdAt(layout, op.pane), op.zone, someSplits);
      return { next: change.layout, removed: change.removed, added: layout.root ? [POOL[op.item]] : [POOL[op.item]] };
    }
    case "split": {
      const change = P.split(layout, paneIdAt(layout, op.pane), op.direction, POOL[op.item], someSplits);
      return { next: change.layout, removed: change.removed, added: [POOL[op.item]] };
    }
    case "rekey": {
      const next = P.rekey(layout, KEYS[op.from], POOL[op.to]);
      return { next, removed: [POOL[op.from]], added: [POOL[op.to]] };
    }
    case "retain": {
      const drop = new Set(op.drop.map((i) => KEYS[i]));
      const change = P.retain(layout, (it) => !drop.has(itemKey(it)));
      return { next: change.layout, removed: change.removed, added: [] };
    }
    case "activate":
      return same(P.activate(layout, KEYS[op.key]));
    case "activatePane":
      return same(P.activatePane(layout, paneIdAt(layout, op.pane)));
    case "step":
      return same(P.stepByPosition(layout, op.step));
    case "index":
      return same(P.activateIndex(layout, op.n));
    case "paneIndex":
      return same(P.activatePaneIndex(layout, op.n));
    case "side":
      return same(P.moveToSide(layout, op.side, someSplits));
    case "merge":
      return same(P.mergeAll(layout));
    case "adopt":
      return { next: P.adopt(layout, POOL[op.item]), removed: [], added: [POOL[op.item]] };
  }
}

describe("pane and tab rules (property)", () => {
  it("hold after any sequence of operations, and no tab is lost on the way", () => {
    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 60 }), (ops) => {
        let layout = P.EMPTY_LAYOUT;
        for (const op of ops) {
          const before = new Set(keys(layout));
          const pinnedBefore = pinnedKeys(layout);
          const { next, removed, added } = step(layout, op);
          expect(P.layoutProblems(next), JSON.stringify(op)).toEqual([]);
          // Never two tabs of the same item.
          const after = keys(next);
          expect(new Set(after).size).toBe(after.length);
          // Exactly one active pane whenever a pane exists.
          expect(next.root === null).toBe(next.activePaneId === null);
          expect(listPanes(next.root).length).toBeLessThanOrEqual(MAX_PANES);
          // Whatever left the layout was either reported or replaced by a rekey.
          const reported = new Set(removed.map(itemKey));
          for (const key of before) {
            if (!after.includes(key)) expect(reported.has(key), `${key} lost by ${JSON.stringify(op)}`).toBe(true);
          }
          // Nothing appears out of nowhere.
          const allowed = new Set(added.map(itemKey));
          for (const key of after) expect(before.has(key) || allowed.has(key)).toBe(true);
          if (op.op === "open") {
            // The opened item is on screen in the active pane.
            expect(P.activeKey(next)).toBe(KEYS[op.item]);
            // A plain open never replaces a pinned tab.
            for (const key of pinnedBefore) expect(after).toContain(key);
            // Nor a terminal: its program would end.
            expect(removed.some((tab) => tab.kind === "terminal")).toBe(false);
          }
          if (op.op === "closeOthers") for (const key of pinnedBefore) expect(after).toContain(key);
          layout = next;
        }
      }),
      { numRuns: 400 },
    );
  });

  it("an item already open is shown where it is by every open mode, never duplicated", () => {
    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 30 }), item, fc.constantFrom<P.OpenMode>("replace", "tab"), (ops, i, mode) => {
        let layout = P.EMPTY_LAYOUT;
        for (const op of ops) layout = step(layout, op).next;
        const key = KEYS[i];
        const where = P.locate(layout, key)?.pane.id;
        const change = P.open(layout, POOL[i], mode);
        if (where) {
          // Already open: nothing is replaced, it is shown where it is.
          expect(change.removed).toEqual([]);
          expect(P.locate(change.layout, key)?.pane.id).toBe(where);
          expect(P.activeKey(change.layout)).toBe(key);
        }
        expect(keys(change.layout).filter((k) => k === key)).toHaveLength(1);
      }),
      { numRuns: 300 },
    );
  });
});

describe("opening (#83 decision 1)", () => {
  const a = chat("a");
  const b = chat("b");
  const c = chat("c");

  it("a plain open replaces the shown tab and reports it", () => {
    const one = P.open(P.EMPTY_LAYOUT, a, "replace").layout;
    const change = P.open(one, b, "replace");
    expect(keys(change.layout)).toEqual([itemKey(b)]);
    expect(change.removed).toEqual([a]);
  });

  it("a plain open over a pinned tab opens a new tab instead", () => {
    let layout = P.open(P.EMPTY_LAYOUT, a, "replace").layout;
    layout = P.setPinned(layout, itemKey(a), true);
    const change = P.open(layout, b, "replace");
    expect(keys(change.layout)).toEqual([itemKey(a), itemKey(b)]);
    expect(change.removed).toEqual([]);
  });

  it("a new tab goes right after the shown one, never inside the pinned block", () => {
    let layout = P.open(P.EMPTY_LAYOUT, a, "tab").layout;
    layout = P.open(layout, b, "tab").layout;
    layout = P.setPinned(layout, itemKey(b), true);
    layout = P.activate(layout, itemKey(b));
    layout = P.open(layout, c, "tab").layout;
    expect(keys(layout)).toEqual([itemKey(b), itemKey(c), itemKey(a)]);
  });

  it("beside opens a new pane to the right and makes it active", () => {
    let layout = P.open(P.EMPTY_LAYOUT, a, "tab").layout;
    layout = P.open(layout, b, "beside").layout;
    const panes = listPanes(layout.root);
    expect(panes.map((p) => p.tabs.map(itemKey))).toEqual([[itemKey(a)], [itemKey(b)]]);
    expect(layout.activePaneId).toBe(panes[1].id);
  });

  it("beside without room opens a tab in the active pane", () => {
    let layout = P.open(P.EMPTY_LAYOUT, a, "tab").layout;
    layout = P.open(layout, b, "beside", () => false).layout;
    expect(listPanes(layout.root)).toHaveLength(1);
    expect(P.activeKey(layout)).toBe(itemKey(b));
  });
});

describe("closing", () => {
  it("the last tab closed closes the pane and the space goes to its neighbour", () => {
    let layout = P.open(P.EMPTY_LAYOUT, chat("a"), "tab").layout;
    layout = P.open(layout, chat("b"), "beside").layout;
    const change = P.close(layout, itemKey(chat("b")));
    expect(listPanes(change.layout.root)).toHaveLength(1);
    expect(change.layout.root?.kind).toBe("pane");
    expect(P.activeKey(change.layout)).toBe(itemKey(chat("a")));
  });

  it("closing the shown tab shows the most recently used one", () => {
    let layout = P.EMPTY_LAYOUT;
    for (const id of ["a", "b", "c"]) layout = P.open(layout, chat(id), "tab").layout;
    layout = P.activate(layout, itemKey(chat("a")));
    layout = P.activate(layout, itemKey(chat("c")));
    expect(P.activeKey(P.close(layout, itemKey(chat("c"))).layout)).toBe(itemKey(chat("a")));
  });

  it("close others keeps the pinned tabs", () => {
    let layout = P.EMPTY_LAYOUT;
    for (const id of ["a", "b", "c"]) layout = P.open(layout, chat(id), "tab").layout;
    layout = P.setPinned(layout, itemKey(chat("a")), true);
    const pane = listPanes(layout.root)[0];
    const change = P.closeOthers(layout, pane.id, itemKey(chat("c")));
    expect(keys(change.layout)).toEqual([itemKey(chat("a")), itemKey(chat("c"))]);
    expect(change.removed.map(itemKey)).toEqual([itemKey(chat("b"))]);
  });
});

describe("moving", () => {
  it("dropping an open item on another pane's edge moves it, the emptied pane closes", () => {
    let layout = P.open(P.EMPTY_LAYOUT, chat("a"), "tab").layout;
    layout = P.open(layout, chat("b"), "beside").layout;
    const [left] = listPanes(layout.root);
    const change = P.place(layout, chat("b"), left.id, "bottom");
    const panes = listPanes(change.layout.root);
    expect(panes.map((p) => p.tabs.map(itemKey))).toEqual([[itemKey(chat("a"))], [itemKey(chat("b"))]]);
    expect(change.layout.root?.kind === "split" && change.layout.root.direction).toBe("col");
  });

  it("Ctrl+Alt+arrow moves the shown tab to the pane on that side", () => {
    let layout = P.open(P.EMPTY_LAYOUT, chat("a"), "tab").layout;
    layout = P.open(layout, chat("c"), "tab").layout;
    layout = P.open(layout, chat("b"), "beside").layout;
    layout = P.activatePaneIndex(layout, 1);
    layout = P.moveToSide(layout, "right");
    const panes = listPanes(layout.root);
    expect(panes[1].tabs.map(itemKey)).toEqual([itemKey(chat("b")), itemKey(chat("c"))]);
    expect(layout.activePaneId).toBe(panes[1].id);
  });

  it("a draft that gets its real id keeps its tab, place and pin", () => {
    let layout = P.open(P.EMPTY_LAYOUT, chat("a"), "tab").layout;
    layout = P.open(layout, chat(null), "tab").layout;
    layout = P.setPinned(layout, itemKey(chat(null)), true);
    layout = P.rekey(layout, itemKey(chat(null)), chat("z"));
    const pane = listPanes(layout.root)[0];
    expect(pane.tabs.map(itemKey)).toEqual([itemKey(chat("z")), itemKey(chat("a"))]);
    expect(pane.pinned).toEqual([itemKey(chat("z"))]);
    expect(pane.activeKey).toBe(itemKey(chat("z")));
  });
});

describe("tab order shortcuts", () => {
  it("walk by position wraps, Alt+9 is the last tab", () => {
    let layout = P.EMPTY_LAYOUT;
    for (const id of ["a", "b", "c"]) layout = P.open(layout, chat(id), "tab").layout;
    expect(P.activeKey(P.stepByPosition(layout, 1))).toBe(itemKey(chat("a")));
    expect(P.activeKey(P.activateIndex(layout, 1))).toBe(itemKey(chat("a")));
    expect(P.activeKey(P.activateIndex(P.activateIndex(layout, 1), 9))).toBe(itemKey(chat("c")));
  });

  it("recent order puts the last used tab first", () => {
    let layout = P.EMPTY_LAYOUT;
    for (const id of ["a", "b", "c"]) layout = P.open(layout, chat(id), "tab").layout;
    layout = P.activate(layout, itemKey(chat("a")));
    expect(P.recentKeys(layout)).toEqual([itemKey(chat("a")), itemKey(chat("c")), itemKey(chat("b"))]);
  });
});
