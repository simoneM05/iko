import { useEffect, useRef, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import Check from "../icons/check";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../shadcn/dropdown-menu";
import { cn } from "../shadcn/utils";

export type ContextMenuItems = (ContextMenuEntry | "separator")[];

export interface ContextMenuEntry {
  id: string;
  label: ReactNode;
  icon: ReactNode;
  danger?: boolean;
  keepOpen?: boolean;
  disabled?: boolean;
  /** The current choice of a submenu. */
  checked?: boolean;
  /** Native tooltip — used to explain why a disabled entry is unavailable. */
  title?: string;
  /** With the keys held during the click: Ctrl opens a link outside. */
  onSelect?: (held: { ctrlKey: boolean; metaKey: boolean }) => void;
  /** Opens beside the menu instead of doing something. `icons`: a grid of
   *  icons, each label becoming its name and tooltip. */
  submenu?: { items: ContextMenuItems; as?: "icons" };
}

const GLASS = "k-glass max-w-[calc(100vw-16px)] p-1.5";
const ROW =
  "min-h-[34px] cursor-pointer gap-2.5 rounded-xl px-2.5 text-[13.5px] leading-5 focus:bg-(--k-glass-hover) focus:text-foreground data-[variant=destructive]:focus:bg-(--k-glass-hover) dark:data-[variant=destructive]:focus:bg-(--k-glass-hover)";

/**
 * The right-click menu of the app (file tree, sidebar rows, …): a shadcn/ui
 * dropdown menu on glass, opened at the pointer. Feature menus own their entries; they
 * mount this with the pointer position and unmount it on `onClose`.
 */
export function ContextMenu({ x, y, ariaLabel, entries, width, onClose }: {
  x: number;
  y: number;
  ariaLabel: string;
  /** For entries that need more room than a name. */
  width?: number;
  entries: ContextMenuItems;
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
        style={{ width: width ?? 210 }}
        className={cn(GLASS, "max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto")}
        onContextMenu={(e) => e.preventDefault()}
        // The anchor is not a control, and an entry may have opened a field.
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <Entries entries={entries} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Entries({ entries }: { entries: ContextMenuItems }) {
  return entries.map((entry, i) => {
    if (entry === "separator") {
      return <DropdownMenuSeparator key={`sep-${i}`} className="mx-2.5 my-1.5 bg-(--k-glass-line)" />;
    }
    const face = (
      <>
        <span className="shrink-0 text-muted-foreground" aria-hidden>
          {entry.icon}
        </span>
        <span className="truncate">{entry.label}</span>
      </>
    );
    if (entry.submenu) {
      const { items, as } = entry.submenu;
      return (
        <DropdownMenuSub key={entry.id}>
          <DropdownMenuSubTrigger disabled={entry.disabled} title={entry.title} className={cn(ROW, "data-[state=open]:bg-(--k-glass-hover) data-[state=open]:text-foreground")}>
            {face}
          </DropdownMenuSubTrigger>
          {/* Out of the menu: glass inside glass cannot blur. */}
          <DropdownMenuPortal>
            <DropdownMenuSubContent
              // Past the padding of both menus: 8px between the two glasses,
              // the first row level with the one that opened it.
              sideOffset={14}
              alignOffset={-6}
              collisionPadding={8}
              className={cn(GLASS, "max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto", as === "icons" ? "grid grid-cols-6 gap-0.5" : "min-w-[200px]")}
            >
              {as === "icons" ? <IconEntries entries={items} /> : <Entries entries={items} />}
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
      );
    }
    return (
      <DropdownMenuItem
        key={entry.id}
        disabled={entry.disabled}
        variant={entry.danger ? "destructive" : "default"}
        title={entry.title}
        aria-current={entry.checked || undefined}
        // Disabled entries keep the pointer, for their title.
        className={cn(ROW, "data-[disabled]:pointer-events-auto data-[disabled]:cursor-not-allowed")}
        {...choosing(entry)}
      >
        {face}
        {entry.checked && <Check aria-hidden className="ml-auto size-4 shrink-0 text-foreground" />}
      </DropdownMenuItem>
    );
  });
}

function IconEntries({ entries }: { entries: ContextMenuItems }) {
  return entries.map((entry) => {
    if (entry === "separator") return null;
    const name = typeof entry.label === "string" ? entry.label : undefined;
    return (
      <DropdownMenuItem
        key={entry.id}
        disabled={entry.disabled}
        aria-label={name}
        aria-current={entry.checked || undefined}
        title={name}
        className={cn(
          "size-10 cursor-pointer justify-center rounded-[10px] p-0 focus:bg-(--k-glass-hover)",
          entry.checked && "bg-foreground text-background focus:bg-foreground focus:text-background",
        )}
        {...choosing(entry)}
      >
        {entry.icon}
      </DropdownMenuItem>
    );
  });
}

const choosing = (entry: ContextMenuEntry) => {
  let held = { ctrlKey: false, metaKey: false };
  return {
    // Runs before the choice, which does not say which keys were held.
    onClick: ({ ctrlKey, metaKey }: MouseEvent) => {
      held = { ctrlKey, metaKey };
    },
    // Releasing the right button that opened the menu chooses nothing.
    onPointerUp: (e: PointerEvent) => {
      if (e.button !== 0) e.preventDefault();
    },
    onSelect: (e: Event) => {
      if (entry.keepOpen) e.preventDefault();
      entry.onSelect?.(held);
    },
  };
};
