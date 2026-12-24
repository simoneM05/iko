/** `github.err.x` → `views.tracker.x`; anything else is a network error. */
export const errorKey = (e: unknown): string => {
  const s = String(e);
  return /^github\.err\.[a-z_]+$/.test(s) ? `views.tracker.${s.slice(11)}` : "views.tracker.network";
};
