import type { KeyboardEvent } from "react";

/** The arrows go from one row (`[data-git-row]`) to the next, as in the list of
 *  the chats; a row that `follow` accepts is opened too. */
export function moveWithArrows(event: KeyboardEvent<HTMLElement>, follow: (row: HTMLElement) => boolean) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-git-row]")];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  const next = at < 0 ? undefined : rows[at + (event.key === "ArrowDown" ? 1 : -1)];
  if (!next) return;
  event.preventDefault();
  next.focus();
  if (follow(next)) next.click();
}
