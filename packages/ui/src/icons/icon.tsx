/**
 * The icons of the app: Fluent UI System Icons drawn for 16px, one file each
 * (scripts/icons/build-icons.mjs). At 12px the small drawing is used where
 * there is one; every other size scales the 16px one.
 */
import { forwardRef, type ForwardRefExoticComponent, type RefAttributes, type SVGProps } from "react";

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "ref" | "strokeWidth"> {
  size?: number | string;
}
export type IconType = ForwardRefExoticComponent<IconProps & RefAttributes<SVGSVGElement>>;

/** `d` is a filled outline, `line` a stroke one pixel thick. */
type Art = { d: string; small?: string } | { line: string };

const isSmall = (className: string | undefined, size: number | string) =>
  /(?:^|\s)size-3(?:\s|$)/.test(className ?? "") || (!/(?:^|\s)size-/.test(className ?? "") && Number(size) === 12);

export function icon(name: string, art: Art): IconType {
  const Drawn = forwardRef<SVGSVGElement, IconProps>(function Drawn(
    { size = 16, className, children, ...props },
    ref,
  ) {
    const small = "small" in art && isSmall(className, props.width ?? size) ? art.small : undefined;
    const named = props["aria-label"] !== undefined || props["aria-labelledby"] !== undefined || props.role !== undefined;
    const box = small ? 12 : 16;
    return (
      <svg
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox={`0 0 ${box} ${box}`}
        fill="none"
        aria-hidden={named || children ? undefined : true}
        {...props}
        className={`icon icon-${name}${className ? ` ${className}` : ""}`}
      >
        {children}
        {"line" in art ? (
          <path d={art.line} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <path d={small ?? art.d} fill="currentColor" />
        )}
      </svg>
    );
  });
  Drawn.displayName = name;
  return Drawn;
}
