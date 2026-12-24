import { useId, type AriaAttributes, type MouseEventHandler, type ReactNode } from "react";
import { Checkbox as ShadcnCheckbox } from "../../../shadcn/checkbox";
import { cn } from "../../../shadcn/utils";

export interface CheckboxProps extends Pick<AriaAttributes, "aria-label" | "aria-labelledby" | "aria-describedby"> {
  isSelected?: boolean;
  isIndeterminate?: boolean;
  isDisabled?: boolean;
  onChange?: (isSelected: boolean) => void;
  size?: "sm" | "md";
  className?: string;
  children?: ReactNode;
  /** Second line under the label: part of the click target, read as the
   *  description, not as the name. */
  hint?: ReactNode;
  onClick?: MouseEventHandler<HTMLLabelElement>;
}

/** The shadcn/ui checkbox with its label and hint. */
export function Checkbox({ isSelected, isIndeterminate, isDisabled, onChange, size = "md", className, children, hint, onClick, ...props }: CheckboxProps) {
  const id = useId();
  return (
    <label
      onClick={onClick}
      className={cn(
        "select-none",
        hint != null ? "grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-0.5" : "inline-flex items-center gap-2",
        isDisabled ? "cursor-not-allowed" : "cursor-pointer",
        className,
      )}
    >
      <ShadcnCheckbox
        checked={isIndeterminate ? "indeterminate" : isSelected}
        disabled={isDisabled}
        // A mixed box becomes checked, as a native one does.
        onCheckedChange={(next) => onChange?.(next === true)}
        className={size === "sm" ? "size-3.5 [&_svg]:size-2.5" : undefined}
        aria-labelledby={children != null ? `${id}-label` : undefined}
        aria-describedby={hint != null ? `${id}-hint` : undefined}
        {...props}
      />
      {children != null && (
        <span id={`${id}-label`} className={size === "sm" ? "text-[13px]" : "text-sm"}>
          {children}
        </span>
      )}
      {hint != null && (
        <span id={`${id}-hint`} className="col-start-2 text-xs text-muted-foreground">
          {hint}
        </span>
      )}
    </label>
  );
}
