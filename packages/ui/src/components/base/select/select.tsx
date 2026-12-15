import type { AriaAttributes, ReactNode } from "react";
import {
  Select as ShadcnSelect,
  SelectContent,
  SelectGroup,
  SelectItem as ShadcnItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "../../../shadcn/select";
import { cn } from "../../../shadcn/utils";

export interface SelectProps extends Pick<AriaAttributes, "aria-label" | "aria-labelledby"> {
  selectedKey?: string | null;
  onSelectionChange?: (key: string) => void;
  isDisabled?: boolean;
  className?: string;
  triggerClassName?: string;
  popoverClassName?: string;
  size?: "sm" | "md";
  /** `row`: the compact trigger of the settings rows. */
  variant?: "default" | "row";
  /** What the trigger shows; by default the chosen item. */
  renderValue?: ReactNode;
  placeholder?: string;
  children: ReactNode;
}

/** Radix keeps "" for "nothing chosen", but here it is a real option ("no
 *  project"), so every id travels with a prefix. */
const encode = (key: string) => `k:${key}`;

/** Single choice on the shadcn/ui select. */
export function Select({
  selectedKey,
  onSelectionChange,
  isDisabled,
  className,
  triggerClassName,
  popoverClassName,
  size = "md",
  variant = "default",
  renderValue,
  placeholder,
  children,
  ...aria
}: SelectProps) {
  return (
    <ShadcnSelect
      value={selectedKey == null ? "" : encode(selectedKey)}
      onValueChange={(value) => value.startsWith("k:") && onSelectionChange?.(value.slice(2))}
      disabled={isDisabled}
    >
      <SelectTrigger
        {...aria}
        size={variant === "row" || size === "sm" ? "sm" : "default"}
        className={cn("w-full min-w-0 cursor-pointer", variant === "row" && "px-2.5", className, triggerClassName)}
      >
        <SelectValue placeholder={placeholder}>{renderValue}</SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="end" className={cn("max-w-[calc(100vw-32px)]", popoverClassName)}>
        {children}
      </SelectContent>
    </ShadcnSelect>
  );
}

export interface SelectItemProps {
  id: string;
  /** What typing in the open list matches, when the content is not plain text. */
  textValue?: string;
  isDisabled?: boolean;
  className?: string;
  children?: ReactNode;
}

export function SelectItem({ id, isDisabled, ...props }: SelectItemProps) {
  return <ShadcnItem value={encode(id)} disabled={isDisabled} {...props} />;
}

/** A titled group of options (bundled and installed fonts). */
export function SelectSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <SelectGroup>
      <SelectLabel>{title}</SelectLabel>
      {children}
    </SelectGroup>
  );
}
