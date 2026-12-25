// @vitest-environment node
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as P from "@thock/chat/features/chat/split/panes";
import { migrateV1Layout, parseSavedLayout, serializeLayout } from "@thock/chat/features/chat/split/persist";
import { chatItem, fileItem, itemKey, listPanes, terminalItem, type LayoutNode } from "@thock/chat/features/chat/split/tree";

/** What a restart has to bring back (#84 "Riavvio"): panes, ratios, tabs (order, pinned, shown) and the active pane. */
function shape(layout: P.Layout) {
  const walk = (node: LayoutNode | null): unknown => {
    if (!node) return null;
    if (node.kind === "pane") {
      return { tabs: node.tabs.map(itemKey), active: node.activeKey, pinned: node.pinned, isActive: node.id === layout.activePaneId };
    }
    return { dir: node.direction, ratio: node.ratio, first: walk(node.first), second: walk(node.second) };
  };
  return walk(layout.root);
}

const chat = (id: string | null, path = "/repo") => chatItem({ engine: "claude", sessionId: id, workspacePath: path });

function sample(): P.Layout {
  let layout = P.open(P.EMPTY_LAYOUT, chat("a"), "tab").layout;
  layout = P.open(layout, fileItem("/repo/a.ts"), "tab").layout;
  layout = P.open(layout, chat(null), "tab").layout;
  layout = P.setPinned(layout, itemKey(fileItem("/repo/a.ts")), true);
  layout = P.open(layout, chat("b"), "beside").layout;
  layout = P.place(layout, chat("c"), layout.activePaneId!, "bottom").layout;
  layout = P.activatePaneIndex(layout, 2);
  return layout;
}

describe("saved layout v2", () => {
  it("round-trips panes, ratios, tab order, pins, shown tab and active pane", () => {
    const layout = sample();
    const text = serializeLayout(layout)!;
    const back = parseSavedLayout(JSON.parse(text));
    expect(back).not.toBeNull();
    expect(shape(back!)).toEqual(shape(layout));
    expect(P.layoutProblems(back!)).toEqual([]);
  });

  it("leaves the terminals out: the tab behind one is shown, a pane of terminals goes", () => {
    let layout = P.open(P.EMPTY_LAYOUT, chat("a"), "tab").layout;
    layout = P.open(layout, chat("b"), "tab").layout;
    layout = P.open(layout, terminalItem("t1", "/repo"), "tab").layout;
    layout = P.open(layout, terminalItem("t2", "/repo"), "beside").layout;
    const back = parseSavedLayout(JSON.parse(serializeLayout(layout)!))!;
    const panes = listPanes(back.root);
    expect(panes.map((pane) => pane.tabs.map(itemKey))).toEqual([["claude/a", "claude/b"]]);
    expect(panes[0].activeKey).toBe("claude/b");
    expect(P.layoutProblems(back)).toEqual([]);
    expect(serializeLayout(P.open(P.EMPTY_LAYOUT, terminalItem("t1", "/repo"), "tab").layout)).toBeNull();
  });

  it("round-trips any layout the rules can build", () => {
    const pool = [chat("a"), chat("b"), chat("c"), chat(null), fileItem("/x"), fileItem("/y")];
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            i: fc.nat({ max: pool.length - 1 }),
            mode: fc.constantFrom<P.OpenMode>("replace", "tab", "beside"),
            pin: fc.boolean(),
          }),
          { minLength: 1, maxLength: 20 },
        ),
        (ops) => {
          let layout = P.EMPTY_LAYOUT;
          for (const op of ops) {
            layout = P.open(layout, pool[op.i], op.mode).layout;
            if (op.pin) layout = P.setPinned(layout, itemKey(pool[op.i]), true);
          }
          const back = parseSavedLayout(JSON.parse(serializeLayout(layout)!));
          expect(shape(back!)).toEqual(shape(layout));
        },
      ),
      { numRuns: 200 },
    );
  });

  it("nothing open saves nothing", () => {
    expect(serializeLayout(P.EMPTY_LAYOUT)).toBeNull();
  });

  it("drops an unreadable value whole", () => {
    expect(parseSavedLayout(null)).toBeNull();
    expect(parseSavedLayout({ version: 1, root: {} })).toBeNull();
    expect(parseSavedLayout({ version: 2, root: { kind: "pane", tabs: [], active: 0, pinned: [] } })).toBeNull();
    expect(parseSavedLayout({ version: 2, root: { kind: "weird" } })).toBeNull();
  });

  it("refuses a value with the same conversation in two panes", () => {
    const tab = { kind: "chat", session: { engine: "claude", sessionId: "a", workspacePath: "/repo" } };
    const pane = { kind: "pane", tabs: [tab], active: 0, pinned: [] };
    expect(parseSavedLayout({ version: 2, root: { kind: "split", direction: "row", ratio: 0.5, first: pane, second: pane } })).toBeNull();
  });

  it("skips unreadable tabs and moves pinned tabs to the front", () => {
    const back = parseSavedLayout({
      version: 2,
      root: {
        kind: "pane",
        tabs: [
          { kind: "chat", session: { engine: "claude", sessionId: "a", workspacePath: "/repo" } },
          { kind: "chat", session: { engine: 3 } },
          { kind: "file", path: "/repo/x.ts" },
        ],
        active: 2,
        pinned: [2],
      },
    });
    const pane = listPanes(back!.root)[0];
    expect(pane.tabs.map(itemKey)).toEqual(["file:/repo/x.ts", "claude/a"]);
    expect(pane.pinned).toEqual(["file:/repo/x.ts"]);
    expect(pane.activeKey).toBe("file:/repo/x.ts");
  });
});

describe("migration from v1", () => {
  it("turns each pane's conversation into a one-tab pane and drops empty panes", () => {
    const session = (id: string) => ({ engine: "claude", sessionId: id, workspacePath: "/repo" });
    const back = migrateV1Layout({
      root: {
        kind: "split",
        direction: "row",
        ratio: 0.3,
        first: { kind: "pane", session: session("a") },
        second: {
          kind: "split",
          direction: "col",
          ratio: 0.5,
          first: { kind: "pane", session: null },
          second: { kind: "pane", session: session("b") },
        },
      },
      focusedPaneId: "pane-1",
    });
    expect(back).not.toBeNull();
    expect(listPanes(back!.root).map((pane) => pane.tabs.map(itemKey))).toEqual([["claude/a"], ["claude/b"]]);
    expect(back!.root?.kind === "split" && back!.root.ratio).toBeCloseTo(0.3);
    expect(P.layoutProblems(back!)).toEqual([]);
  });

  it("drops a v1 value without any conversation", () => {
    expect(migrateV1Layout({ root: { kind: "pane", session: null } })).toBeNull();
    expect(migrateV1Layout("garbage")).toBeNull();
  });
});
