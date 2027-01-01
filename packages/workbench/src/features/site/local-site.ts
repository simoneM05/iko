/** Addresses of sites served by this computer. On macOS and Windows they open in
 *  a frame of Kitsubi's page, and only these: its CSP lets no other address in
 *  (tauri.conf.json). On Linux they have a view of their own (web-page.ts). */

const HOSTS = String.raw`(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])`;
const IN_TEXT = new RegExp(String.raw`http:\/\/${HOSTS}:\d{1,5}(?:\/[^\s"'<>)\]\`*]*)?`, "g");
// Colours a dev server writes in the middle of its address.
const ANSI = /\x1b\[[0-9;]*m/g;

/** What was written, as an address that can be shown: `5173`, `:5173/cart`
 *  and `localhost:5173` are enough. Null for anything that is not a site of
 *  this computer, and for Kitsubi itself: in a frame it would be the same origin
 *  as the app around it. */
export function localSite(written: string, own = globalThis.location?.origin): string | null {
  const text = written.trim();
  if (!text) return null;
  const full = /^:?\d{1,5}(?=$|[/?#])/.test(text) ? `http://localhost:${text.replace(/^:/, "")}`
    : /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `http://${text}`;
  // Every address of this computer is not one a browser can open.
  const named = full.replace(/^(http:\/\/)(?:0\.0\.0\.0|\[::1?\])(?=$|[:/?#])/i, "$1localhost");
  let url: URL;
  try {
    url = new URL(named);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" || (url.hostname !== "localhost" && url.hostname !== "127.0.0.1")) return null;
  if (url.username || url.password || url.origin === own) return null;
  return url.href;
}

/** The last address of this computer in a text. */
export function siteInText(text: string): string | null {
  const found = text.replace(ANSI, "").match(IN_TEXT)?.at(-1);
  return found ? localSite(found.replace(/[.,;:!?]+$/, "")) : null;
}

/** An address as it is shown: without what is always the same. */
export const siteName = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");
