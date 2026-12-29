import type { TFunction } from "i18next";
import { create } from "zustand";
import { sessionTitle } from "@thock/ipc/session-title";
import { engineDisplayName } from "../../../components/application/ai-chat/session-engine-filter";
import type { CitedChat } from "../pasted-text";
import { useChatStore } from "../store";
import { sessionKey } from "../store/persistence";

/** Read by a model, and by `citedChatUnread` to tell the user. */
export const NOT_READ_YET = "Its messages had not been read yet when this was sent.";
export const NOT_READABLE = "Its messages could not be read.";

/** The cited chat that was asked for and cannot be opened, because it is
 *  archived or no longer exists: `HandoffHost` says so. */
export const useCitedChat = create<{ gone: { name: string; archived?: boolean } | null }>(() => ({ gone: null }));

const metaOf = ({ engine, sessionId }: CitedChat) =>
  useChatStore.getState().sessions.find((session) => session.engine === engine && session.sessionId === sessionId);

/** Why the agent does not know what the chat says, in the user's words. */
export function citedChatUnread(text: string, sent: boolean, t: TFunction): string | undefined {
  if (text.endsWith(NOT_READABLE)) return t("chat.citedChatUnread");
  // While the message is being written, reading it is a matter of moments.
  return sent && text.endsWith(NOT_READ_YET) ? t("chat.citedChatUnread") : undefined;
}

/** The chat behind a name: its title now, agent and project. */
export function citedChatHint(chat: CitedChat, name: string, unread: string | undefined, t: TFunction): string {
  const meta = metaOf(chat);
  const path = meta?.workspacePath || chat.workspacePath;
  const project =
    useChatStore.getState().workspaces.find((workspace) => workspace.path === path)?.name ||
    path.split(/[/\\]/).filter(Boolean).pop();
  return [
    meta ? sessionTitle(meta, name) : name,
    [engineDisplayName(chat.engine), project].filter(Boolean).join(" · "),
    unread && t("chat.citedChatUnreadHint"),
  ].filter(Boolean).join("\n");
}

/** Takes the cited chats off the message written in `key`: its text went
 *  elsewhere, and they show nowhere else. */
export function forgetCitedChats(key: string): void {
  const { composerAttachments, setComposerAttachments } = useChatStore.getState();
  const current = composerAttachments[key];
  if (!current?.texts?.some((text) => text.chat)) return;
  setComposerAttachments(key, { ...current, texts: current.texts.filter((text) => !text.chat) });
}

/** Goes to the cited chat, or says why it cannot. */
export function openCitedChat(chat: CitedChat, name: string): void {
  const meta = metaOf(chat);
  if (!meta) {
    const key = sessionKey(chat.engine, chat.sessionId, chat.workspacePath);
    useCitedChat.setState({ gone: { name, archived: Boolean(useChatStore.getState().archivedSessionKeys[key]) } });
    return;
  }
  void useChatStore.getState().selectSession(meta.engine, meta.sessionId, meta.workspacePath || chat.workspacePath);
}
