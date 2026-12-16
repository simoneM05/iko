import { forwardRef, type AriaAttributes, type ReactNode } from "react";
import { Switch as ShadcnSwitch } from "../../../shadcn/switch";
import { cn } from "../../../shadcn/utils";

export interface SwitchProps extends Pick<AriaAttributes, "aria-label" | "aria-labelledby" | "aria-describedby"> {
  id?: string;
  isSelected?: boolean;
  defaultSelected?: boolean;
  isDisabled?: boolean;
  onChange?: (isSelected: boolean) => void;
  size?: "sm" | "md";
  className?: string;
  /** Label after the switch; part of the click target. */
  children?: ReactNode;
}

/** The shadcn/ui switch, with an optional label. */
export const Switch = forwardRef<HTMLButtonElement, SwitchProps>(function Switch(
  { isSelected, defaultSelected, isDisabled, onChange, size = "md", className, children, ...props },
  ref,
) {
  const control = (
    <ShadcnSwitch
      ref={ref}
      checked={isSelected}
      defaultChecked={defaultSelected}
      disabled={isDisabled}
      onCheckedChange={onChange}
      // `sm` is the settings row size; shadcn's own sm (14px) is too small to hit.
      className={cn("cursor-pointer", size === "sm" && "h-4.5 w-8", children == null && className)}
      {...props}
    />
  );
  if (children == null || children === false) return control;
  return (
    <label className={cn("inline-flex items-center gap-2 text-sm select-none", isDisabled ? "cursor-not-allowed" : "cursor-pointer", className)}>
      {control}
      <span>{children}</span>
    </label>
  );
});
