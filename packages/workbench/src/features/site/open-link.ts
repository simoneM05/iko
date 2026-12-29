import { isWeb, openExternal } from "@thock/ipc/platform";
import { useSites } from "./store";
import { usePublished } from "./published";
import { isClaudeArtifact } from "./web-page";

/** The keys held during a click. */
export interface HeldKeys {
  ctrlKey: boolean;
  metaKey: boolean;
}

/** Settings cover the window: a page opened in the panel would be behind them. */
const panelCovered = () => window.location.hash.startsWith("#/settings");

/** A link someone clicked: it opens in the Browser panel. With Ctrl (Cmd on
 *  macOS), and where the panel cannot show it, it goes to the system browser.
 *  True when it opened here. */
export function openLink(url: string, held?: HeldKeys): boolean {
  if (isClaudeArtifact(url)) usePublished.getState().remember([{ url, title: "" }]);
  const outside = held?.ctrlKey || held?.metaKey;
  if (!outside && !isWeb && !panelCovered() && useSites.getState().open(url)) return true;
  openExternal(url);
  return false;
}
