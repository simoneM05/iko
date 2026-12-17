/**
 * Open/pinned state of the top-bar limits panel (#110), as a reducer so the
 * rules are tested without a DOM:
 *
 * - the pointer on the icon (or on the panel) opens it, leaving closes it,
 *   unless it was pinned;
 * - a press (click, or Enter/Space on the focused icon) pins it open, a
 *   second press closes it;
 * - Esc or a click outside closes it, pinned or not.
 */
export interface LimitsPopoverState {
  open: boolean;
  pinned: boolean;
}

export type LimitsPopoverEvent = "hover" | "leave" | "press" | "dismiss";

export const LIMITS_POPOVER_CLOSED: LimitsPopoverState = { open: false, pinned: false };

export function nextLimitsPopover(
  state: LimitsPopoverState,
  event: LimitsPopoverEvent,
): LimitsPopoverState {
  switch (event) {
    case "hover":
      return state.open ? state : { open: true, pinned: false };
    case "leave":
      return state.pinned ? state : LIMITS_POPOVER_CLOSED;
    case "press":
      return state.pinned ? LIMITS_POPOVER_CLOSED : { open: true, pinned: true };
    case "dismiss":
      return LIMITS_POPOVER_CLOSED;
  }
}

/** How long the panel waits after the pointer leaves before closing
 *  (--k-dur-base): enough to cross the gap between icon and panel. */
export const LIMITS_LEAVE_MS = 150;
