import { forwardRef, type ComponentProps, type ReactNode } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { PlainButton } from "../components/base/buttons/plain-button";
import type { IconName } from "./icons";
import { Icon, kx } from "./primitives";

/**
 * A row of a panel's list, after shadcn's Item: a mark, a title, what ends the
 * row; in a tall one the facts go under the title. `itemVariants` alone is for
 * a row that is not one button (a field, a row with buttons of its own).
 */
export const itemVariants = cva("group relative flex w-full min-w-0 shrink-0 rounded-[10px] text-left text-ui text-fg-1 transition-colors duration-(--k-dur-instant)", {
  variants: {
    size: {
      line: "h-9 items-center gap-2",
      tall: "flex-col gap-1 py-[7px] [[data-k-density=compact]_&]:py-1",
    },
    tone: {
      plain: "hover:bg-hover",
      quiet: "text-panel-dim hover:bg-hover hover:text-fg-1",
      selected: "bg-selected",
      filled: "bg-hover",
      /** The colour is given by the caller. */
      own: "",
    },
  },
  defaultVariants: { size: "line", tone: "plain" },
});

export const Item = forwardRef<HTMLButtonElement, Omit<ComponentProps<typeof PlainButton>, "ref"> & VariantProps<typeof itemVariants>>(function Item({ size, tone, className, ...props }, ref) {
  // With its ref a menu can open from it.
  return <PlainButton ref={ref} className={kx(itemVariants({ size, tone }), "px-2", className)} {...props} />;
});

/** The first line of a tall row. */
export function ItemHead({ children }: { children: ReactNode }) {
  return <span className="flex h-[18px] w-full min-w-0 items-center gap-2">{children}</span>;
}

export function ItemTitle({ className, ...props }: ComponentProps<"span">) {
  return <span data-row-label className={kx("min-w-0 flex-1 truncate", className)} {...props} />;
}

/** The icon before a title, as large as an agent's mark. */
export function ItemIcon({ name }: { name: IconName }) {
  return <Icon name={name} className="size-[13px] shrink-0 text-panel-dim group-hover:text-fg-1" />;
}

/** The second line of a tall row, under the title and not under its mark. */
export function ItemFacts({ children }: { children: ReactNode }) {
  return <span data-row-where className="flex h-4 w-full min-w-0 items-center gap-2 pl-[21px] text-[length:var(--k-text-row)] text-panel-dim">{children}</span>;
}

/** A small icon and a name, cut when there is no room; the `first` one is cut
 *  last. A short one, which only its icon explains, is whole and `says` what it is. */
export function ItemFact({ icon, text, first, says }: { icon: IconName; text: string; first?: boolean; says?: string }) {
  return (
    <span role={says ? "img" : undefined} aria-label={says} title={says} className={kx("flex items-center gap-1", says ? "shrink-0" : first ? "max-w-[60%] shrink-0" : "min-w-0")}>
      <Icon name={icon} className="size-[11px] shrink-0 opacity-75" />
      <span className="truncate">{text}</span>
    </span>
  );
}

/** The name of a group of rows. */
export function ItemLabel({ className, ...props }: ComponentProps<"li">) {
  return <li className={kx("flex h-6 items-center pl-2 text-[length:var(--k-text-row)] font-medium text-panel-dim not-first:mt-2.5", className)} {...props} />;
}
