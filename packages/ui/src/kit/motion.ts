/**
 * Motion values for the `motion` library, matching the CSS tokens in
 * tokens.css (--k-dur-*, --k-ease): 70/110/150/240ms, nothing longer.
 * Wrap the shell in <MotionConfig reducedMotion="user"> so the system
 * "reduce motion" setting turns these into instant changes.
 */
export const kEase = [0.2, 0, 0.38, 0.9] as const;

export const kDur = {
  instant: 0.07,
  fast: 0.11,
  base: 0.15,
  slow: 0.24,
} as const;

/** Layout moves (a panel opening, the sidebar folding into the rail). */
export const kSlow = { duration: kDur.slow, ease: kEase } as const;
/** Small moves (a tab underline, a fade). */
export const kBase = { duration: kDur.base, ease: kEase } as const;
