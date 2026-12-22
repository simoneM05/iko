import { create } from "zustand";
import type { MessageSearchHit, SearchNear } from "@thock/ipc";

/** What the shell lends to the command palette so it can search messages too.
 *  Without it (the classic UI has its own session search) the palette only
 *  lists commands and never queries the messages. */
export interface MessageSearchHost {
  /** Where the user is, read when a query runs. */
  near: () => SearchNear;
  /** "project · folder" of a hit, as the sidebar names it. */
  placeOf: (hit: MessageSearchHit) => string;
  /** Open the conversation at the message; `query` is what found it. */
  onOpen: (hit: MessageSearchHit, query: string) => void;
}

export const useMessageSearchHost = create<{ host: MessageSearchHost | null }>(() => ({ host: null }));

/** Returns the disposer. */
export function registerMessageSearch(host: MessageSearchHost): () => void {
  useMessageSearchHost.setState({ host });
  return () => {
    if (useMessageSearchHost.getState().host === host) useMessageSearchHost.setState({ host: null });
  };
}
