import type { ComponentType, HTMLAttributes, ReactNode } from "react";
import { useSettingsAnchorFlash } from "../../application/settings/settings-rows";
import { Toggle } from "../../../shadcn/toggle";
import { cn } from "../../../shadcn/utils";

/** A row of view switches. They drive local state, not tab panels, so each is
 *  a shadcn/ui toggle and not a Tabs trigger. */
export function PillTabList({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div role="group" className={cn("inline-flex items-center gap-1", className)} {...props} />;
}

export function PillTab({ icon: Icon, isSelected, onSelect, title, anchor, children, className }: {
  icon?: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  isSelected: boolean;
  onSelect: () => void;
  /** Name and hint of the icon-only form; omit it next to a visible label. */
  title?: string;
  /** Settings-search anchor: search can reveal a page tab. */
  anchor?: string;
  children?: ReactNode;
  className?: string;
}) {
  const flashing = useSettingsAnchorFlash(anchor);
  return (
    <Toggle
      size="sm"
      pressed={isSelected}
      onPressedChange={onSelect}
      data-setting-anchor={anchor}
      aria-label={title}
      title={title}
      className={cn("h-7 min-w-7 shrink-0 cursor-pointer gap-1.5 px-2 text-[13px]", flashing && "ring-2 ring-ring ring-inset", className)}
    >
      {Icon && <Icon aria-hidden />}
      {children}
    </Toggle>
  );
}
