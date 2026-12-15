"use client";

import { forwardRef, type ReactNode } from "react";
import { Switch as AriaSwitch } from "react-aria-components";
import type { SwitchProps as AriaSwitchProps } from "react-aria-components";
import { cx } from "../../../utils/cx";
import { switchSizes } from "./switch-sizes";

/**
 * Flat switch of the new UI (docs/ricerca/design/impostazioni.md §5.4).
 *
 * Two shapes × three sizes, plus off / on:
 *   shape   pill (default) or rectangle
 *   size    sm 28×16 · md 36×20 · lg 44×24   (track w×h; knob = h − 2·2px)
 *
 * Anatomy:
 *   track   off → line-strong, on → the accent (bg-accent-solid). Solid
 *           fills only: no gradients, no inset shadows.
 *   knob    plain white, slides by (w − knob − 2·pad) in 110ms.
 *   focus   2px accent ring outside the track, 2px offset, focus-visible only.
 *   disabled  50% opacity.
 *
 * The track visual lives in `SwitchTrack` so `Switch` and any card variant
 * share it. Built on react-aria Switch: native toggle semantics, keyboard
 * support, focus-visible ring, optional label via `children`.
 */

export type SwitchSize = "sm" | "md" | "lg";
export type SwitchShape = "pill" | "rectangle";

export interface SwitchVisualState {
  isSelected: boolean;
  isDisabled: boolean;
  isFocusVisible: boolean;
}

/**
 * The track + knob visual. Pure presentation — the react-aria Switch owns
 * the input and passes its render state in.
 */
export function SwitchTrack({
  state,
  size = "md",
  shape = "pill",
}: {
  state: SwitchVisualState;
  size?: SwitchSize;
  shape?: SwitchShape;
}) {
  const s = switchSizes[size];

  return (
    <span
      aria-hidden
      className={cx(
        "relative shrink-0 transition-colors duration-(--k-dur-fast) ease-(--k-ease)",
        s.track,
        s.trackRadius[shape],
        state.isSelected ? "bg-accent-solid" : "bg-line-strong",
        state.isDisabled && "opacity-50",
        state.isFocusVisible && "ring-2 ring-accent-solid ring-offset-2 ring-offset-sheet",
      )}
    >
      <span
        className={cx(
          "absolute bg-white transition-transform duration-(--k-dur-fast) ease-(--k-ease)",
          s.thumb,
          s.thumbRadius[shape],
          s.offset,
          state.isSelected && s.travel,
        )}
      />
    </span>
  );
}

export interface SwitchProps extends Omit<AriaSwitchProps, "children"> {
  children?: ReactNode;
  size?: SwitchSize;
  shape?: SwitchShape;
}

/**
 * `forwardRef` is load-bearing: react-aria's tooltip/`Focusable` wrappers
 * clone their trigger and need the ref to land on a DOM node. A plain function
 * component that merely reads `ref` out of props does not get one under React
 * 18 — React logs "Function components cannot be given refs", the trigger ref
 * stays null, and the tooltip anchors to the viewport corner instead of the
 * pill.
 */
export const Switch = forwardRef<HTMLLabelElement, SwitchProps>(function Switch(
  { className, children, size = "md", shape = "pill", ...props },
  ref,
) {
  return (
    <AriaSwitch
      ref={ref}
      {...props}
      className={(state) =>
        cx(
          "group inline-flex items-center gap-2 select-none",
          state.isDisabled ? "cursor-not-allowed" : "cursor-pointer",
          typeof className === "function" ? className(state) : className,
        )
      }
    >
      {(state) => (
        <>
          <SwitchTrack state={state} size={size} shape={shape} />
          {children != null && children !== false && (
            <span className="text-[13px] leading-5 text-fg-1">{children}</span>
          )}
        </>
      )}
    </AriaSwitch>
  );
});
