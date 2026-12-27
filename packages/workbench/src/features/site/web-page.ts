import { IS_LINUX, isWeb } from "@thock/ipc/platform";

/** Pages of the web open in the Browser panel only where the window can draw a
 *  view of its own over Iko's page (site_view.rs). Elsewhere they open in the
 *  system browser. */
export const webPagesOpenHere = () => IS_LINUX && !isWeb;

/** What was written, as the address of a page of the web: `claude.ai/new` is
 *  enough. Null for anything but https, and for a name or password in it. */
export function webPage(written: string): string | null {
  const text = written.trim();
  if (!text || /\s/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/?#]+:\d+(?:$|[/?#])/.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  // A single word is not a site: more likely a search, or a mistake.
  return /\.[a-z\d-]{2,}$/i.test(url.hostname) && !/^[\d.]+$/.test(url.hostname) ? url.href : null;
}

export const isWebPage = (url: string) => url.startsWith("https://");

/** A page published on claude.ai: an artifact or a design. */
export const isClaudeArtifact = (url: string) => /^https:\/\/claude\.ai\/(?:code\/|public\/)?artifacts?\/[^/?#]/.test(url);
