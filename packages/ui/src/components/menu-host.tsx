import { useEffect, useRef } from "react";
import { create } from "zustand";
import { ContextMenu, type ContextMenuItems } from "./context-menu";

export interface MenuContent {
  /** The name of the menu, for a screen reader. */
  label: string;
  entries: ContextMenuItems;
}

interface OpenMenu extends MenuContent {
  x: number;
  y: number;
  /** One more for each opening, so that the next one starts again. */
  turn: number;
}

const useMenu = create<{ menu: OpenMenu | null }>(() => ({ menu: null }));
let turns = 0;

type PointerLike = Pick<MouseEvent, "clientX" | "clientY" | "preventDefault" | "stopPropagation">;

/** Opens the right-click menu of something at the pointer. The one menu of the
 *  window is drawn by `MenuHost`, so a row needs no state of its own. */
export function openMenu(event: PointerLike, label: string, entries: ContextMenuItems): void {
  event.preventDefault();
  event.stopPropagation();
  // From the keyboard the pointer is nowhere: the menu starts from the element.
  let { clientX: x, clientY: y } = event;
  if (!x && !y && document.activeElement) {
    const box = document.activeElement.getBoundingClientRect();
    x = box.left + 12;
    y = box.top + box.height / 2;
  }
  useMenu.setState({ menu: { x, y, label, entries: tidy(entries), turn: ++turns } });
}

export const closeMenu = () => useMenu.setState({ menu: null });

/** Without separators at the ends or side by side. */
export function tidy(entries: ContextMenuItems): ContextMenuItems {
  const kept: ContextMenuItems = [];
  for (const entry of entries) {
    if (entry === "separator" && (kept.length === 0 || kept.at(-1) === "separator")) continue;
    kept.push(entry);
  }
  if (kept.at(-1) === "separator") kept.pop();
  return kept;
}

/** Where the menu of the system is the useful one: writing and pictures. */
const NATIVE = "input, textarea, select, [contenteditable=''], [contenteditable='true'], img, iframe, [role='dialog'] [data-native-menu]";

/**
 * Draws the open menu and gives one to everything that has none: `fallback`
 * says what it holds from what is under the pointer. A part with its own menu
 * marks the event as handled, and nothing happens here.
 */
export function MenuHost({ fallback }: { fallback: (target: Element) => MenuContent | null }) {
  const menu = useMenu((s) => s.menu);
  const latest = useRef(fallback);
  latest.current = fallback;
  useEffect(() => {
    const open = (event: MouseEvent) => {
      const target = event.target;
      if (event.defaultPrevented || !(target instanceof Element) || target.closest(NATIVE)) return;
      const content = latest.current(target);
      if (content?.entries.length) openMenu(event, content.label, content.entries);
    };
    window.addEventListener("contextmenu", open);
    return () => {
      window.removeEventListener("contextmenu", open);
      closeMenu();
    };
  }, []);
  if (!menu) return null;
  return <ContextMenu key={menu.turn} x={menu.x} y={menu.y} ariaLabel={menu.label} entries={menu.entries} width={230} onClose={closeMenu} />;
}
