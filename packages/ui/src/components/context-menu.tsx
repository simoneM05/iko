import { useEffect, useRef, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../shadcn/dropdown-menu";

export interface ContextMenuEntry {
  id: string;
  label: ReactNode;
  icon: ReactNode;
  danger?: boolean;
  keepOpen?: boolean;
  disabled?: boolean;
  /** Native tooltip — used to explain why a disabled entry is unavailable. */
  title?: string;
  onSelect: () => void;
}

/**
 * The right-click menu of the app (file tree, sidebar rows, …): a shadcn/ui
 * dropdown menu opened at the pointer. Feature menus own their entries; they
 * mount this with the pointer position and unmount it on `onClose`.
 */
export function ContextMenu({ x, y, ariaLabel, entries, onClose }: {
  x: number;
  y: number;
  ariaLabel: string;
  entries: (ContextMenuEntry | "separator")[];
  onClose: () => void;
}) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  // The pointer position means nothing once the window changed or lost focus.
  useEffect(() => {
    const close = () => onCloseRef.current();
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, []);

  return (
    <DropdownMenu open modal={false} onOpenChange={(open) => !open && onClose()}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: x, top: y }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        aria-label={ariaLabel}
        aria-labelledby={undefined}
        align="start"
        sideOffset={2}
        collisionPadding={8}
        className="w-52"
        onContextMenu={(e) => e.preventDefault()}
        // The anchor is not a control, and an entry may have opened a field.
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        {entries.map((entry, i) =>
          entry === "separator" ? (
            <DropdownMenuSeparator key={`sep-${i}`} />
          ) : (
            <DropdownMenuItem
              key={entry.id}
              disabled={entry.disabled}
              variant={entry.danger ? "destructive" : "default"}
              title={entry.title}
              // Disabled entries keep the pointer, for their title.
              className="cursor-pointer data-[disabled]:pointer-events-auto data-[disabled]:cursor-not-allowed"
              // Releasing the right button that opened the menu chooses nothing.
              onPointerUp={(e) => e.button !== 0 && e.preventDefault()}
              onSelect={(e) => {
                if (entry.keepOpen) e.preventDefault();
                entry.onSelect();
              }}
            >
              <span className="shrink-0 text-muted-foreground" aria-hidden>
                {entry.icon}
              </span>
              <span className="truncate">{entry.label}</span>
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
