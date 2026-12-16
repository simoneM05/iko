import { forwardRef, useRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shadcn/popover";
import { cn } from "../../../shadcn/utils";
import { MENU_ITEM, MENU_ITEM_ACTIVE, MENU_ITEM_INTERACTIVE } from "./menu-styles";

/**
 * A button that opens a free-form panel, on the shadcn/ui popover: groups of
 * actions, a search field, a colour picker. For a plain list of actions use
 * shadcn's DropdownMenu, for one value use Select.
 *
 *   <Dropdown isOpen={open} onOpenChange={setOpen}>
 *     <DropdownTrigger>Open</DropdownTrigger>
 *     <DropdownPopover aria-label="Actions" placement="bottom start">…</DropdownPopover>
 *   </Dropdown>
 */
export function Dropdown({ isOpen, onOpenChange, children }: {
  isOpen?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Popover open={isOpen} onOpenChange={onOpenChange}>
      {children}
    </Popover>
  );
}

/** The element that opens the panel, styled by the caller. */
export const DropdownTrigger = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<"button">>(function DropdownTrigger(
  { className, ...props },
  ref,
) {
  return (
    <PopoverTrigger asChild>
      <button
        ref={ref}
        type="button"
        className={cn("cursor-pointer outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50", className)}
        {...props}
      />
    </PopoverTrigger>
  );
});

type Side = "top" | "bottom";
type Align = "start" | "end";

export function DropdownPopover({ placement = "bottom start", offset = 4, className, children, ...aria }: {
  "aria-label": string;
  placement?: `${Side} ${Align}`;
  offset?: number;
  className?: string;
  children: ReactNode;
}) {
  const [side, align] = placement.split(" ") as [Side, Align];
  const ref = useRef<HTMLDivElement>(null);
  return (
    <PopoverContent
      {...aria}
      ref={ref}
      side={side}
      align={align}
      sideOffset={offset}
      collisionPadding={8}
      // The panel takes the focus, not its first row, which would look chosen;
      // a search field marked `data-autofocus` takes it instead.
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        (ref.current?.querySelector<HTMLElement>("[data-autofocus]") ?? ref.current)?.focus();
      }}
      className={cn(
        "flex max-h-(--radix-popover-content-available-height) w-64 max-w-[calc(100vw-32px)] flex-col overflow-y-auto p-1",
        className,
      )}
    >
      {children}
    </PopoverContent>
  );
}

export function DropdownGroup({ label, className, children }: { label?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex w-full flex-col", className)}>
      {label && <span className="px-2 py-1.5 text-xs font-medium text-muted-foreground">{label}</span>}
      {children}
    </div>
  );
}

export function DropdownItem({ selected, onSelect, className, children }: {
  /** The current choice. */
  selected?: boolean;
  onSelect?: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(MENU_ITEM, selected ? MENU_ITEM_ACTIVE : MENU_ITEM_INTERACTIVE, className)}
    >
      {children}
    </button>
  );
}

export function DropdownDivider({ className }: { className?: string }) {
  return <div className={cn("-mx-1 my-1 h-px shrink-0 bg-border", className)} />;
}
