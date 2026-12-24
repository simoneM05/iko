import { useEffect, type ReactNode, type RefObject } from "react";
import { Dialog, DialogContent, DialogTitle } from "../shadcn/dialog";
import { cn } from "../shadcn/utils";

/**
 * The shell of the search palettes (commands, sessions): a shadcn/ui dialog
 * near the top of the window, whose arrows and Enter drive a list while the
 * search field keeps the focus. The caller owns the query and the rows, which
 * carry role="option".
 */
export function PaletteDialog({ open, label, onClose, count, active, onActiveChange, onPick, listRef, className, children }: {
  open: boolean;
  label: string;
  onClose: () => void;
  /** How many rows the list shows. */
  count: number;
  active: number;
  onActiveChange: (index: number) => void;
  onPick: (index: number) => void;
  listRef: RefObject<HTMLElement>;
  className?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    // On window: the keys work wherever the focus is inside the palette.
    const onKeyDown = (e: KeyboardEvent) => {
      // Enter that confirms an IME candidate must not pick a row.
      if (e.isComposing) return;
      if (e.key === "ArrowDown") onActiveChange(Math.max(0, Math.min(active + 1, count - 1)));
      else if (e.key === "ArrowUp") onActiveChange(Math.max(active - 1, 0));
      else if (e.key === "Enter") {
        if (count > 0) onPick(active);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  // Headings sit between the rows, so count the options, not the children.
  useEffect(() => {
    if (open) listRef.current?.querySelectorAll("[role=option]")[active]?.scrollIntoView?.({ block: "nearest" });
  }, [open, active, listRef]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        overlayClassName="items-start px-4 pt-[15vh]"
        onEscapeKeyDown={(e) => {
          if (e.isComposing) e.preventDefault();
        }}
        className={cn("flex max-w-full flex-col gap-0 overflow-hidden rounded-xl bg-popover p-0 text-popover-foreground sm:max-w-full", className)}
      >
        <DialogTitle className="sr-only">{label}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}
