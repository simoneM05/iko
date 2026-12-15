import { useRef, useState, type ReactNode } from "react";
import { ContextMenu, type ContextMenuEntry } from "@thock/ui/components/context-menu";
import { Icon, kx } from "@thock/ui/kit/primitives";

/** Width of the shared menu chrome (`w-52`), used to right-align it. */
const MENU_WIDTH = 208;
/** A press on the trigger while the menu is open first closes it through the
 *  menu's outside-press handler (window capture, same dispatch); the click
 *  that follows must not reopen it. */
const SAME_PRESS_MS = 50;

/**
 * "…" button that opens the Changes pane's secondary actions under itself,
 * right-aligned. Uses the app's portal menu chrome so dismissal (Escape,
 * outside press, blur) matches every other menu.
 */
export function ChangesMoreMenu({
  label,
  entries,
  glyph,
  className,
}: {
  /** Accessible name, tooltip and menu label. */
  label: string;
  entries: (ContextMenuEntry | "separator")[];
  /** Replaces the "…" glyph, e.g. with a refresh spinner while it runs. */
  glyph?: ReactNode;
  className?: string;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closedAt = useRef(Number.NEGATIVE_INFINITY);
  const swallowClick = useRef(false);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onPointerDown={() => {
          swallowClick.current = performance.now() - closedAt.current < SAME_PRESS_MS;
        }}
        onClick={() => {
          if (swallowClick.current) {
            swallowClick.current = false;
            return;
          }
          if (anchor !== null) {
            setAnchor(null);
            return;
          }
          const rect = triggerRef.current?.getBoundingClientRect();
          setAnchor({
            x: (rect?.right ?? 0) - MENU_WIDTH,
            y: (rect?.bottom ?? 0) + 4,
          });
        }}
        className={kx(
          "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-2",
          "transition-colors duration-(--k-dur-instant) hover:bg-hover hover:text-fg-1",
          anchor !== null && "bg-selected text-fg-1",
          className,
        )}
      >
        {glyph ?? <Icon name="more" size="inline" />}
      </button>
      {anchor !== null && (
        <ContextMenu
          x={anchor.x}
          y={anchor.y}
          ariaLabel={label}
          entries={entries}
          onClose={() => {
            closedAt.current = performance.now();
            setAnchor(null);
          }}
        />
      )}
    </>
  );
}
