import { create } from "zustand";
import { useChatStore } from "./store";
import { sessionKey, type ActiveSession } from "./store/persistence";

/** The conversation a `/clear` put away, by the key of the empty one in its
 *  place: the composer offers it back until the first message leaves. */
export const useClearedChats = create<{ previous: Record<string, ActiveSession> }>(() => ({ previous: {} }));

let watching = false;

/** A key like "new chat of this project" comes back: once this one is closed
 *  or started, the offer must not show up in the next. From the first use: the
 *  chat store may still be loading when this module does. */
function watch(): void {
  if (watching) return;
  watching = true;
  useChatStore.subscribe((state) => {
    for (const key of Object.keys(useClearedChats.getState().previous)) {
      const open = state.openTabs.some((tab) => sessionKey(tab.engine, tab.sessionId, tab.workspacePath) === key);
      if (!open || (state.bySession[key]?.messages.length ?? 0) > 0) forgetCleared(key);
    }
  });
}

export function rememberCleared(key: string, session: ActiveSession): void {
  watch();
  useClearedChats.setState((s) => ({ previous: { ...s.previous, [key]: session } }));
}

export function forgetCleared(key: string): void {
  useClearedChats.setState(({ previous: { [key]: _gone, ...previous } }) => ({ previous }));
}

