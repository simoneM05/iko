import { useEffect, useState } from "react";
import { ipc } from "@thock/ipc";

/** Enough for the sheet and its preview, not for a whole log. */
const HEAD_CHARS = 6000;
const MAX_ENTRIES = 24;
const heads = new Map<string, string>();

/** The start of an attached file, as text. Undefined while it is read, null
 *  for a folder, a binary or a file that is gone. What was read is painted
 *  first when the row comes back, then read again: the file is live. */
export function useFileHead(path: string | null): string | null | undefined {
  const [state, setState] = useState<{ path: string; head: string | null } | null>(null);
  useEffect(() => {
    // A network share is not read just because a message names it.
    if (path === null || /^[\\/]{2}/.test(path)) return;
    let live = true;
    const settle = (head: string | null) => {
      heads.delete(path);
      if (head !== null) heads.set(path, head);
      if (heads.size > MAX_ENTRIES) heads.delete(heads.keys().next().value!);
      if (live) setState({ path, head });
    };
    // `/C:/x`, as a mention writes it, back to `C:/x`.
    void ipc.readFile(path.replace(/^\/(?=[A-Za-z]:[\\/])/, "")).then(
      (content) => settle(content.kind === "text" ? (content.text ?? "").slice(0, HEAD_CHARS) : null),
      () => settle(null),
    );
    return () => {
      live = false;
    };
  }, [path]);
  if (path === null || /^[\\/]{2}/.test(path)) return null;
  return state?.path === path ? state.head : heads.get(path);
}
