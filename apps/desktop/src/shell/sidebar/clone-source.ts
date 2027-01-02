/** Where a project is copied from. */
export interface CloneSource {
  url: string;
  /** The folder it gets. */
  name: string;
  /** Whose it is, for people: "gitlab.com/acme". */
  from: string;
}

const clean = (path: string) => path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");

function source(host: string, path: string, url: string): CloneSource | null {
  const parts = clean(path).split("/");
  const name = parts.pop() ?? "";
  // The name becomes a folder: nothing that could leave it, or hide it.
  if (parts.length === 0 || !/^[\w-][\w.-]*$/.test(name)) return null;
  return { url, name, from: [host, ...parts].join("/") };
}

/** What someone typed or pasted, when it says where a repository is. */
export function cloneSource(text: string): CloneSource | null {
  const typed = text.trim();
  if (/\s/.test(typed)) return null;
  const ssh = /^[\w-]+@([\w.-]+):(.+)$/.exec(typed);
  if (ssh) return source(ssh[1], ssh[2], typed);
  const full = /^(?:https|ssh):\/\//.test(typed);
  // "gitlab.com/acme/shop", copied without its beginning.
  if (full || /^[\w-]+(\.[\w-]+)+\/[^/]+\/.+/.test(typed)) {
    try {
      const url = new URL(full ? typed : `https://${typed}`);
      // A page of a GitHub repository is that repository.
      const path = url.hostname === "github.com" ? url.pathname.split("/").slice(0, 3).join("/") : url.pathname;
      return source(url.hostname, path, `${url.protocol}//${url.username ? `${url.username}@` : ""}${url.host}${path}`);
    } catch {
      return null;
    }
  }
  return /^[\w-]+\/[\w.-]+$/.test(typed) ? source("github.com", typed, `https://github.com/${clean(typed)}`) : null;
}
