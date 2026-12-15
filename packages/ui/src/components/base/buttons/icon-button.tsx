import { forwardRef, type ComponentType, type ReactNode } from "react";
import { Button, type ButtonProps } from "./button";

export interface IconButtonProps extends Omit<ButtonProps, "variant" | "size" | "iconOnly" | "leadingIcon" | "trailingIcon" | "children"> {
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  size?: "medium" | "small";
  /** Replaces the icon, for animated ones that need a stable identity. */
  children?: ReactNode;
  /** There is no visible label. */
  "aria-label": string;
}

/** Outlined square button with one icon. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({ icon, ...props }, ref) {
  return <Button ref={ref} variant="secondary" iconOnly leadingIcon={icon} {...props} />;
});
