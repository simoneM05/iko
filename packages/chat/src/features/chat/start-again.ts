import type { ContextTarget } from "@thock/ipc";
import { sessionTitle } from "@thock/ipc/session-title";
import { handoverName, handoverParts, handoverText } from "./handover";
import { showNewChat } from "./new-chat-cue";
import { newPastedText, type PastedText } from "./pasted-text";
import { composerBridgeRef } from "./split/composer-bridge";
import { useChatStore } from "./store";
import { EMPTY_ATTACHMENTS } from "./store/attachments";
import { sessionKey, type ActiveSession } from "./store/persistence";

/** A new chat of the same project that knows where this one got: what it
 *  takes is attached, and leaves with the first message. No model is asked. */
export function startAgain(from: ActiveSession, source: ContextTarget | null, sourceTokens: number) {
  const store = useChatStore.getState();
  const { messages, nextBefore } = store.bySession[sessionKey(from.engine, from.sessionId, from.workspacePath)] ?? {};
  const meta = store.sessions.find((s) => s.engine === from.engine && s.sessionId === from.sessionId);
  const parts = handoverParts(messages ?? [], {
    workspacePath: from.workspacePath,
    // Only the last pages are loaded: the first request comes from the list.
    firstRequest: nextBefore == null ? undefined : meta?.preview,
  });
  store.startNewChat(from.workspacePath, from.engine);
  showNewChat(composerBridgeRef, null);
  if (parts.length === 0) return;
  const key = sessionKey(from.engine, null, from.workspacePath);
  const current = useChatStore.getState().composerAttachments[key] ?? EMPTY_ATTACHMENTS;
  const attached: PastedText = {
    ...newPastedText(handoverText(parts), true),
    name: handoverName(meta ? sessionTitle(meta, "") : "") || undefined,
    handover: { parts, source, sourceTokens },
  };
  // A new chat still empty may have one from an earlier click: the last wins.
  const others = (current.texts ?? []).filter((text) => !text.handover);
  store.setComposerAttachments(key, { ...current, texts: [...others, attached] });
}
