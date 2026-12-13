import type { ReactNode } from "react";
import { cx } from "../../utils/cx";

/** Keyboard key cap — one modifier/key segment of a shortcut (⌘, ⇧, K…). */
export function Kbd({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <kbd
      className={cx(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-kbd-line bg-kbd-bg px-1 font-sans text-[11px] leading-none text-kbd-fg shadow-kbd",
        className,
      )}
    >
      {children}
    </kbd>
  );
}
