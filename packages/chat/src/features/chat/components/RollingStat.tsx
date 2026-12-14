/**
 * Rolling +N / −N digits on the "Edited" pill: a home-made odometer (one 0-9
 * strip per digit + translateY).
 *
 * History: the animation originally came from the reference project's
 * `features/composer/components/run-status/RollingStat.tsx`. The early version
 * used @number-flow/react, whose shadow DOM relies on heavy features such as
 * CSS mask / mix-blend-mode: plus-lighter / will-change / mod(); on Windows
 * WebView2 the sign and the first digit kept overlapping (fine on Mac, not
 * reproducible locally), so it became a plain CSS transition: no mask, no
 * blend-mode, no will-change. The v1.0.0 refactor that moved the run-status
 * strip to features/chat dropped this component; it is restored here under
 * the same contract, styled with Tailwind classes instead of a separate CSS
 * file.
 *
 * Notes:
 * - When a digit column mounts or its digit changes, one RAF frame switches
 *   it to the target and the CSS transition does the scrolling.
 * - On first mount displayValue is 0 and a double RAF switches to the target
 *   value, producing the "roll up from 0" effect.
 * - With prefers-reduced-motion the transition is off and the value jumps
 *   (motion-reduce:transition-none).
 * - All digit columns are aria-hidden; the semantic value is fixed by the
 *   root's role="img" + aria-label, so screen readers and tests read the
 *   target value, not the strip contents.
 */
import { memo, useEffect, useRef, useState } from "react";
import { cx } from "@thock/ui/utils/cx";

/** Slightly slowed down so the digit roll is visible to the eye. */
const DEFAULT_DURATION_MS = 900;
const CELLS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

export type RollingStatProps = {
  value: number;
  /** Prefix, e.g. "+" / "−". */
  prefix?: string;
  className?: string;
  /** Roll duration (ms), mapped to the strip's transition-duration. */
  durationMs?: number;
  /** Tests and a11y: fixed final semantic value. */
  "data-testid"?: string;
};

/** One digit: a vertical 0-9 strip, translateY(-N em) selects the digit. */
function DigitColumn({ digit, durationMs }: { digit: number; durationMs: number }) {
  // First mount rolls from 0; a digit change rolls from the current digit to
  // the target.
  const [shown, setShown] = useState(0);

  useEffect(() => {
    if (shown === digit) return;
    const id = window.requestAnimationFrame(() => setShown(digit));
    return () => window.cancelAnimationFrame(id);
  }, [digit, shown]);

  return (
    <span className="inline-block h-[1em] overflow-hidden" data-rolling-digit aria-hidden>
      <span
        className="flex flex-col transition-transform ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
        style={{
          transform: `translateY(-${shown}em)`,
          transitionDuration: `${Math.max(0, durationMs)}ms`,
        }}
      >
        {CELLS.map((d) => (
          <span key={d} className="block h-[1em] leading-none">
            {d}
          </span>
        ))}
      </span>
    </span>
  );
}

export const RollingStat = memo(function RollingStat({
  value,
  prefix = "",
  className,
  durationMs = DEFAULT_DURATION_MS,
  "data-testid": testId,
}: RollingStatProps) {
  const target = Math.max(0, Math.round(value));
  // A non-zero first mount rolls from 0; later updates roll from the current
  // display to the new value.
  const [displayValue, setDisplayValue] = useState(0);
  const mountedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let outer = 0;
    let inner = 0;

    // First mount with target 0: display is already 0, nothing to roll; just
    // record it as applied, avoiding a synchronous setState in the effect.
    if (!mountedRef.current && target === 0) {
      mountedRef.current = true;
      return;
    }

    // First mount: make sure 0 is painted, then set the target (starts the
    // roll). Later: also set the target after two frames (display holds the
    // old value, so the transition start is already painted).
    outer = window.requestAnimationFrame(() => {
      inner = window.requestAnimationFrame(() => {
        if (cancelled) return;
        setDisplayValue(target);
        mountedRef.current = true;
      });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(outer);
      window.cancelAnimationFrame(inner);
    };
  }, [target]);

  const digits = String(displayValue).split("").map(Number);

  return (
    <span
      className={cx("inline-flex items-center leading-none", className)}
      data-testid={testId}
      data-value={target}
      data-display-value={displayValue}
      role="img"
      aria-label={`${prefix}${target}`}
    >
      {prefix ? (
        <span className="shrink-0" aria-hidden>
          {prefix}
        </span>
      ) : null}
      {digits.map((d, i) => (
        // Keyed by right-to-left position: when the number grows, new columns
        // mount on the left and existing ones keep their roll state.
        <DigitColumn key={digits.length - 1 - i} digit={d} durationMs={durationMs} />
      ))}
    </span>
  );
});
