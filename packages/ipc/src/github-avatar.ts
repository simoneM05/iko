/**
 * Pixel size to ask GitHub for when showing an owner avatar at `cssSize`.
 * The download itself happens once in the backend (`git_workspace_avatar`,
 * cached under ~/.kitsubi/cache/avatars), never from the webview.
 */

/** Largest size GitHub's `.png` endpoint accepts. */
const MAX_SIZE = 460;

/** 2× the CSS size keeps the bitmap crisp on retina displays; the endpoint
 *  caps at 460. */
export function githubAvatarPixelSize(cssSize: number): number {
  return Math.min(MAX_SIZE, Math.max(1, Math.round(cssSize * 2)));
}
