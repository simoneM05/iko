/**
 * The icons of the app: Fluent UI System Icons drawn for 16px, one file each
 * (scripts/icons/build-icons.mjs). At 12px the small drawing is used where
 * there is one; every other size scales the 16px one. Their straight lines sit
 * on whole pixels (scripts/icons/snap.mjs).
 */
import { forwardRef, type ForwardRefExoticComponent, type RefAttributes, type SVGProps } from "react";

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "ref" | "strokeWidth"> {
  size?: number | string;
}
export type IconType = ForwardRefExoticComponent<IconProps & RefAttributes<SVGSVGElement>>;

/** `d` is a filled outline, `line` a stroke one pixel thick; `small` and
 *  `smallLine` the same for the 12px drawing. */
interface Art {
  d?: string;
  line?: string;
  small?: string;
  smallLine?: string;
}

const isSmall = (className: string | undefined, size: number | string) =>
  /(?:^|\s)size-3(?:\s|$)/.test(className ?? "") || (!/(?:^|\s)size-/.test(className ?? "") && Number(size) === 12);

export function icon(name: string, art: Art): IconType {
  const Drawn = forwardRef<SVGSVGElement, IconProps>(function Drawn(
    { size = 16, className, children, ...props },
    ref,
  ) {
    const small = (art.small ?? art.smallLine) !== undefined && isSmall(className, props.width ?? size);
    const [d, line] = small ? [art.small, art.smallLine] : [art.d, art.line];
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
        {line !== undefined ? (
          // Skia paints a stroke of exactly 1px as a hairline, up to a quarter lighter
          // than the filled icons beside it.
          <path d={line} stroke="currentColor" strokeWidth={1.01} strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <path d={d} fill="currentColor" />
        )}
      </svg>
    );
  });
  Drawn.displayName = name;
  return Drawn;
}
