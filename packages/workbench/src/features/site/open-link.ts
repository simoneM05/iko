import { openExternal } from "@thock/ipc/platform";
import { useSites } from "./store";
import { usePublished } from "./published";
import { isClaudeArtifact } from "./web-page";

/** A link someone clicked. What Claude published opens beside the chat that
 *  speaks of it; every other link, and where the panel cannot show it, goes to
 *  the system browser. True when it opened here. */
export function openLink(url: string): boolean {
  if (isClaudeArtifact(url)) {
    usePublished.getState().remember([{ url, title: "" }]);
    if (useSites.getState().open(url)) return true;
  }
  openExternal(url);
  return false;
}
