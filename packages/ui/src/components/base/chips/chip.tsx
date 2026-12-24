import type { ReactNode } from "react";
import { Badge } from "../../../reui/badge";
import { Toggle } from "../../../shadcn/toggle";

/** Small rounded filter or tag: with `onClick` a shadcn/ui toggle, otherwise a
 *  badge, so what cannot be pressed never looks pressable. */
export function Chip({ selected, children, onClick, title }: {
  selected?: boolean;
  children: ReactNode;
  onClick?: () => void;
  title?: string;
}) {
  if (!onClick) {
    return (
      <Badge variant="secondary" size="lg" radius="full" title={title}>
        {children}
      </Badge>
    );
  }
  return (
    <Toggle
      variant="outline"
      pressed={Boolean(selected)}
      onPressedChange={onClick}
      title={title}
      className="h-6 min-w-0 cursor-pointer gap-1 rounded-full px-2.5 text-xs"
    >
      {children}
    </Toggle>
  );
}
