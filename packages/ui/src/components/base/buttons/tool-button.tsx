import { forwardRef, type ButtonHTMLAttributes } from "react";
import { Button } from "../../../shadcn/button";
import { cn } from "../../../shadcn/utils";
import { DISABLED } from "./button";

const SIZE = { md: "size-7", sm: "size-6", xs: "size-5 rounded" } as const;

/**
 * The small icon action of rows, headers and bars (28, 24 or 20px): shadcn's
 * ghost button, muted until pointed at. `active` is for toggles that are on.
 * Without visible text it needs an `aria-label` or a `title`.
 */
export const ToolButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { size?: keyof typeof SIZE; active?: boolean }
>(function ToolButton({ size = "md", active, className, type = "button", ...props }, ref) {
  return (
    <Button
      ref={ref}
      type={type}
      variant="ghost"
      size={size === "md" ? "icon-sm" : "icon-xs"}
      className={cn(DISABLED, "text-muted-foreground hover:text-foreground", SIZE[size], active && "bg-accent text-foreground", className)}
      {...props}
    />
  );
});
