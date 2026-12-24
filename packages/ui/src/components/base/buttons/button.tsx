import { forwardRef, type ButtonHTMLAttributes, type ComponentType, type ReactNode } from "react";
import { Button as ShadcnButton } from "../../../shadcn/button";
import { cn } from "../../../shadcn/utils";

/**
 * The app's button props on the shadcn/ui button. Icons are passed as
 * components (`leadingIcon={Plus}`), so their size always follows the button.
 *
 *   <Button iconOnly leadingIcon={Plus} aria-label="Add" />
 *
 * An icon-only button may pass `children` instead, for animated icons (the
 * spin → check feedback of refresh actions).
 */
type IconComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

const VARIANT = { primary: "default", secondary: "outline", ghost: "ghost", danger: "destructive" } as const;
const SIZE = { medium: "default", small: "sm", xs: "xs" } as const;
const ICON_SIZE = { medium: "icon", small: "icon-sm", xs: "icon-xs" } as const;

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  variant?: keyof typeof VARIANT;
  size?: keyof typeof SIZE;
  iconOnly?: boolean;
  leadingIcon?: IconComponent;
  trailingIcon?: IconComponent;
  children?: ReactNode;
}

/** Disabled buttons still take the pointer: their `title` says why. */
export const DISABLED = "cursor-pointer disabled:pointer-events-auto disabled:cursor-not-allowed aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "medium", iconOnly = false, leadingIcon: Leading, trailingIcon: Trailing, children, className, type = "button", ...props },
  ref,
) {
  return (
    <ShadcnButton
      ref={ref}
      type={type}
      variant={VARIANT[variant]}
      size={iconOnly ? ICON_SIZE[size] : SIZE[size]}
      className={cn(DISABLED, className)}
      {...props}
    >
      {Leading && !(iconOnly && children != null) && <Leading aria-hidden />}
      {children}
      {Trailing && !iconOnly && <Trailing aria-hidden />}
    </ShadcnButton>
  );
});
