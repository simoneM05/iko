import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "../../../shadcn/utils";

/**
 * A button whose layout is its content: list rows, cards, folding headers,
 * links inside text, tabs. It brings what every shadcn control shares (focus
 * ring, pointer) and no size or colour of its own; an action is a `Button`, an icon alone a `ToolButton`.
 */
export const PlainButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(function PlainButton(
  { className, type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      data-slot="button"
      className={cn(
        "cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default",
        className,
      )}
      {...props}
    />
  );
});
