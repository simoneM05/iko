/** `<dialog>` shipped in Safari 15.4 / Firefox 98. Before that the element is
 *  unknown and `showModal`/`close` are absent. The callers already drive
 *  visibility through their own classes, so a plain `open` attribute keeps the
 *  surfaces usable; only the top layer, focus trap, Esc handling and
 *  `::backdrop` degrade on those engines. Native opens also set `open`, so
 *  `isModalDialogOpen` is implementation-agnostic. */
export function showModalDialog(dialog: HTMLDialogElement): void {
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}

export function hideModalDialog(dialog: HTMLDialogElement): void {
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
}

export function isModalDialogOpen(dialog: HTMLDialogElement): boolean {
  return dialog.hasAttribute("open");
}
