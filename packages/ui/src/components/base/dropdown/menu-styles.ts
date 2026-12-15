/**
 * The shadcn/ui menu look as classes, for lists that are not a Radix menu:
 * the pickers that open while the caret stays in the composer, the file
 * search, and rows with more than one control.
 */
export const MENU_SURFACE = "rounded-md border bg-popover p-1 text-popover-foreground shadow-md";

export const MENU_ITEMS_CONTAINER = "flex w-full flex-col outline-none";

export const MENU_ITEM =
  "flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none transition-colors";

export const MENU_ITEM_ACTIVE = "bg-accent text-accent-foreground";

export const MENU_ITEM_INTERACTIVE =
  "hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground";
