import { dropZoneAt, type DropZone } from "./tree";

/**
 * Pure pointer → drop-target math for the pane drag layer (#84 "Trascinare").
 *
 * Kept out of `drag.tsx` (non-component exports there break Fast Refresh) and
 * free of React, so the hit-testing can be reasoned about on its own.
 *
 * Two kinds of target:
 * - a tab row (`[data-tab-row=<paneId>]`): the item goes into that row at the
 *   insertion point, shown as a thin vertical bar;
 * - a pane (`[data-split-pane=<paneId>]`): an edge splits that side, the
 *   center adds the item as a tab; a soft filled zone shows which.
 */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type SplitDropTarget =
  | { kind: "pane"; paneId: string; zone: DropZone; rect: Box }
  | { kind: "row"; paneId: string; index: number; rect: Box; barX: number };

/** Inset between the drop hint and the target pane, so it doesn't touch the divider. */
const HINT_PAD = 4;

function boxOf(element: Element): Box {
  const r = element.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/**
 * Insertion index in a row from the pointer's x and the tabs' boxes, in row
 * order: before the first tab whose middle lies right of the pointer. The
 * dragged tab itself does not count, so dropping it on itself changes nothing.
 */
export function rowInsertIndex(
  x: number,
  tabs: Array<{ key: string; left: number; width: number }>,
  draggedKey: string | null,
): { index: number; barX: number } {
  const others = tabs.filter((tab) => tab.key !== draggedKey);
  for (let i = 0; i < others.length; i += 1) {
    const tab = others[i];
    if (x < tab.left + tab.width / 2) return { index: i, barX: tab.left - 1 };
  }
  const last = others[others.length - 1];
  return { index: others.length, barX: last ? last.left + last.width + 1 : 0 };
}

export function dropTargetAt(x: number, y: number, draggedKey: string | null): SplitDropTarget | null {
  const element = document.elementFromPoint(x, y);
  if (!(element instanceof Element)) return null;
  const row = element.closest<HTMLElement>("[data-tab-row]");
  const rowPane = row?.dataset.tabRow;
  if (row && rowPane) {
    const rect = boxOf(row);
    const tabs = Array.from(row.querySelectorAll<HTMLElement>("[data-tab-key]")).map((tab) => {
      const box = tab.getBoundingClientRect();
      return { key: tab.dataset.tabKey ?? "", left: box.left, width: box.width };
    });
    const { index, barX } = rowInsertIndex(x, tabs, draggedKey);
    const anyOther = tabs.some((tab) => tab.key !== draggedKey);
    return { kind: "row", paneId: rowPane, index, rect, barX: anyOther ? barX : rect.left + 8 };
  }
  const pane = element.closest<HTMLElement>("[data-split-pane]");
  const paneId = pane?.dataset.splitPane;
  if (!pane || !paneId) return null;
  const rect = boxOf(pane);
  if (rect.width < 2 || rect.height < 2) return null;
  return {
    kind: "pane",
    paneId,
    zone: dropZoneAt({ x: rect.left, y: rect.top, w: rect.width, h: rect.height }, x, y),
    rect,
  };
}

export function sameTarget(a: SplitDropTarget | null, b: SplitDropTarget | null): boolean {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind || a.paneId !== b.paneId) return false;
  if (
    a.rect.left !== b.rect.left ||
    a.rect.top !== b.rect.top ||
    a.rect.width !== b.rect.width ||
    a.rect.height !== b.rect.height
  ) {
    return false;
  }
  if (a.kind === "row" && b.kind === "row") return a.index === b.index && a.barX === b.barX;
  return a.kind === "pane" && b.kind === "pane" && a.zone === b.zone;
}

/** Drop hint rectangle: the center is the whole pane inset, an edge is half the pane. */
export function dropHintRect(target: { rect: Box; zone: DropZone }): Box {
  const { left, top, width, height } = target.rect;
  const inner = {
    left: left + HINT_PAD,
    top: top + HINT_PAD,
    width: Math.max(0, width - HINT_PAD * 2),
    height: Math.max(0, height - HINT_PAD * 2),
  };
  const halfW = Math.max(0, width / 2 - HINT_PAD * 2);
  const halfH = Math.max(0, height / 2 - HINT_PAD * 2);
  switch (target.zone) {
    case "left":
      return { left: inner.left, top: inner.top, width: halfW, height: inner.height };
    case "right":
      return { left: left + width / 2 + HINT_PAD, top: inner.top, width: halfW, height: inner.height };
    case "top":
      return { left: inner.left, top: inner.top, width: inner.width, height: halfH };
    case "bottom":
      return { left: inner.left, top: top + height / 2 + HINT_PAD, width: inner.width, height: halfH };
    default:
      return inner;
  }
}
