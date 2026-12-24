// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { ActiveSession } from "@thock/chat/features/chat/store/persistence";
import {
  clampRatio,
  dropZoneAt,
  findPane,
  layoutGeometry,
  listPanes,
  makeBranch,
  makePane,
  activeSessionOf,
  canSplitPane,
  MAX_PANES,
  neighborPane,
  removePane,
  setBranchRatio,
  splitPaneWith,
  type LayoutNode,
} from "@thock/chat/features/chat/split/tree";

const solePane = (root: LayoutNode | null) => (root && root.kind === "pane" ? root : null);

function session(id: string): ActiveSession {
  return { engine: "claude", sessionId: id, workspacePath: "/repo" };
}

/** A two-cell tree: A | B (left/right split). */
function twoPanes(): { root: LayoutNode; a: string; b: string } {
  const a = makePane(session("a"));
  const b = makePane(session("b"));
  return { root: makeBranch("row", a, b), a: a.id, b: b.id };
}

function sessionsOf(root: LayoutNode | null) {
  return listPanes(root).map((pane) => activeSessionOf(pane)?.sessionId ?? null);
}

describe("splitPaneWith", () => {
  it("puts a new pane before/after the target", () => {
    const { root, a, b } = twoPanes();
    const left = makePane(session("c"));
    expect(sessionsOf(splitPaneWith(root, a, "before", "row", left))).toEqual([
      "c",
      "a",
      "b",
    ]);
    const right = makePane(session("d"));
    const after = splitPaneWith(root, b, "after", "col", right) as LayoutNode;
    expect(sessionsOf(after)).toEqual(["a", "b", "d"]);
    // The split direction lands on the new branch: splitting down is col.
    const branch = (after as { second: { direction: string } }).second;
    expect(branch.direction).toBe("col");
  });

  it("keeps other panes' node identity (no needless remounts)", () => {
    const { root, a } = twoPanes();
    const next = splitPaneWith(root, a, "after", "row", makePane(session("c")));
    expect(activeSessionOf(listPanes(next)[2])?.sessionId).toBe("b");
    // b's node object keeps the same reference.
    expect(findPane(next, listPanes(root)[1].id)).toBe(listPanes(root)[1]);
  });
});

describe("removePane", () => {
  it("collapses the parent branch and returns the sibling", () => {
    const { root, a, b } = twoPanes();
    const rest = removePane(root, a);
    expect(solePane(rest)?.id).toBe(b);
    expect(solePane(removePane(root, b))?.id).toBe(a);
  });

  it("returns null when the last pane goes away", () => {
    const { root, a } = twoPanes();
    const rest = removePane(root, a);
    const only = solePane(rest);
    expect(only).not.toBeNull();
    expect(removePane(rest!, only!.id)).toBeNull();
  });

  it("keeps the tree untouched for an unknown id", () => {
    const { root } = twoPanes();
    expect(removePane(root, "nope")).toBe(root);
  });
});

describe("setBranchRatio", () => {
  it("clamps ratios and ignores unknown branches", () => {
    const { root } = twoPanes();
    const branchId = (root as { id: string }).id;
    expect((setBranchRatio(root, branchId, 4) as { ratio: number }).ratio).toBe(0.88);
    expect((setBranchRatio(root, branchId, -1) as { ratio: number }).ratio).toBe(0.12);
    expect(setBranchRatio(root, "nope", 0.3)).toBe(root);
    expect(clampRatio(Number.NaN)).toBe(0.5);
  });
});

describe("layoutGeometry", () => {
  it("splits the container rect by ratio", () => {
    const { root } = twoPanes();
    const { panes, dividers } = layoutGeometry(
      setBranchRatio(root, (root as { id: string }).id, 0.25),
    );
    expect(panes.map((p) => p.rect)).toEqual([
      { x: 0, y: 0, w: 0.25, h: 1 },
      { x: 0.25, y: 0, w: 0.75, h: 1 },
    ]);
    expect(dividers).toHaveLength(1);
    expect(dividers[0].rect).toEqual({ x: 0.25, y: 0, w: 0, h: 1 });
    expect(dividers[0].branchRect).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
});

describe("dropZoneAt", () => {
  const rect = { x: 0, y: 0, w: 800, h: 600 };

  it("maps the center to center", () => {
    expect(dropZoneAt(rect, 400, 300)).toBe("center");
  });

  it("maps edges to their side", () => {
    expect(dropZoneAt(rect, 10, 300)).toBe("left");
    expect(dropZoneAt(rect, 790, 300)).toBe("right");
    expect(dropZoneAt(rect, 400, 5)).toBe("top");
    expect(dropZoneAt(rect, 400, 595)).toBe("bottom");
  });

  it("keeps the edge band usable in a narrow pane", () => {
    const narrow = { x: 0, y: 0, w: 200, h: 400 };
    expect(dropZoneAt(narrow, 30, 200)).toBe("left");
    expect(dropZoneAt(narrow, 100, 200)).toBe("center");
  });
});

describe("canSplitPane", () => {
  it("refuses a split that would leave a pane below the readable minimum", () => {
    const { root, a } = twoPanes();
    expect(canSplitPane(root, a, "row", { w: 2000, h: 900 })).toBe(true);
    expect(canSplitPane(root, a, "row", { w: 1000, h: 900 })).toBe(false);
    expect(canSplitPane(root, a, "col", { w: 1000, h: 900 })).toBe(true);
    expect(canSplitPane(root, "nope", "row", null)).toBe(false);
  });

  it("stops at the pane ceiling", () => {
    let root: LayoutNode = makePane(session("p0"));
    for (let i = 1; i < MAX_PANES; i += 1) {
      root = splitPaneWith(root, listPanes(root)[0].id, "after", "row", makePane(session(`p${i}`)));
    }
    expect(listPanes(root)).toHaveLength(MAX_PANES);
    expect(canSplitPane(root, listPanes(root)[0].id, "row", null)).toBe(false);
  });
});

describe("neighborPane", () => {
  it("finds the pane on each side by geometry", () => {
    const a = makePane(session("a"));
    const b = makePane(session("b"));
    const c = makePane(session("c"));
    // a | (b / c)
    const root = makeBranch("row", a, makeBranch("col", b, c));
    expect(neighborPane(root, a.id, "right")).toBe(b.id);
    expect(neighborPane(root, c.id, "left")).toBe(a.id);
    expect(neighborPane(root, b.id, "bottom")).toBe(c.id);
    expect(neighborPane(root, a.id, "left")).toBeNull();
  });
});
