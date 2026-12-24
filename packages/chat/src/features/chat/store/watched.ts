/**
 * Which conversations are on screen besides the active one. With panes side
 * by side, a reply that ends in a pane the user can see is not "unread"
 * (#84): the layout installs the predicate, the store asks it before marking
 * a finished conversation unseen. Leaf module, so the store and the layout can
 * both import it without a cycle.
 */
let watched: (key: string) => boolean = () => false;

export function setWatchedPredicate(predicate: (key: string) => boolean): void {
  watched = predicate;
}

export function isWatchedElsewhere(key: string): boolean {
  return watched(key);
}
