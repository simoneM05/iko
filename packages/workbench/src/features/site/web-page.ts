import { IS_LINUX, isWeb } from "@thock/ipc/platform";

/** Pages of the web open in the Browser panel only where the window can draw a
 *  view of its own over Kitsubi's page (site_view.rs). Elsewhere they open in the
 *  system browser. */
export const webPagesOpenHere = () => IS_LINUX && !isWeb;

/** A site of this computer with a name of its own (`http://shop.localhost`),
 *  but for the names Tauri keeps. A page, not a frame: in a frame its cookies
 *  would be another site's, and no sign-in would work. */
const NAMED_HERE = /^(?!(?:tauri|ipc|asset|thock-preview)\.localhost$)(?:[a-z\d_-]+\.)+localhost$/i;

/** What was written, as the address of a page: `claude.ai/new` is enough. Null
 *  for anything but https or a named site of this computer, and for a name or
 *  password in it. */
export function webPage(written: string): string | null {
  const text = written.trim();
  if (!text || /\s/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/?#]+:\d+(?:$|[/?#])/.test(text) ? text : `${NAMED_HERE.test(/^[^:/?#]*/.exec(text)![0]) ? "http" : "https"}://${text}`);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === "http:" && NAMED_HERE.test(url.hostname)) return url.href;
  if (url.protocol !== "https:") return null;
  // A single word is not a site: more likely a search, or a mistake.
  return /\.[a-z\d-]{2,}$/i.test(url.hostname) && !/^[\d.]+$/.test(url.hostname) ? url.href : null;
}

/** Of the addresses the panel took, those that are a page and not a frame:
 *  where the panel draws pages, the sites of this computer too. In a frame they
 *  could not sign in, and no agent could read them. */
export const isWebPage = (url: string) =>
  url.startsWith("https://") || (URL.canParse(url) && (webPagesOpenHere() || NAMED_HERE.test(new URL(url).hostname)));

/** A page published on claude.ai: an artifact or a design. */
export const isClaudeArtifact = (url: string) => /^https:\/\/claude\.ai\/(?:code\/|public\/)?artifacts?\/[^/?#]/.test(url);
