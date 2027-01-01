/**
 * Arrow keys in a list of the sidebar (#34): Up, Down, Home and End move the
 * focus between its rows (`data-nav-row`). Enter and Space are the buttons'
 * own. Returns whether the key was handled.
 */
export function sidebarListKey(list: HTMLElement, target: HTMLElement, key: string): boolean {
  const rows = Array.from(list.querySelectorAll<HTMLElement>("[data-nav-row]"));
  const at = rows.indexOf(target);
  if (at === -1) return false;
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[key];
  if (to === undefined) return false;
  rows[Math.max(0, Math.min(rows.length - 1, to))]?.focus();
  return true;
}
