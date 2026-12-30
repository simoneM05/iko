import { hopOf } from "@thock/chat/features/chat/handoff/chat-grants";
import { wakeMessage } from "@thock/chat/features/chat/handoff/agent-message";
import { notifyAgentRequest } from "@thock/chat/features/chat/notifications";
import { useChatStore } from "@thock/chat/features/chat/store";
import { sessionKey } from "@thock/chat/features/chat/store/persistence";
import { useAgentRequests, type AgentRequest } from "@thock/workbench/features/agent-requests";
import { reportActionError } from "@thock/workbench/session";

/** What app-control.ts does with the chats: go to one, start one again. */

function chatOf(key: string) {
  const { openTabs, sessions } = useChatStore.getState();
  return [...openTabs, ...sessions].find((each) => sessionKey(each.engine, each.sessionId, each.workspacePath) === key);
}

/** The chat that asked, or else the last one of the project. */
export async function goToProject(workspace: string, key: string | null): Promise<void> {
  const { openTabs, sessions, selectSession, startNewChat } = useChatStore.getState();
  const here = [...openTabs.toReversed(), ...sessions].filter((each) => each.workspacePath === workspace);
  const chat = (key && chatOf(key)) || here.find((each) => each.sessionId);
  if (chat?.sessionId) await selectSession(chat.engine, chat.sessionId, chat.workspacePath);
  else startNewChat(workspace);
}

/** Not the user writing, nor a further agent: as far from them as it was. */
export function wakeChat(key: string, text: string): void {
  const chat = chatOf(key);
  if (!chat?.sessionId) return;
  const target = { engine: chat.engine, sessionId: chat.sessionId, workspacePath: chat.workspacePath };
  void useChatStore.getState().sendFromChat(target, wakeMessage(text), hopOf(key), false, true).then((done) => {
    if (done.state === "failed") reportActionError(done.error);
  });
}

/** A notice, while the card waits, for who does not have the chat in front. */
export function notifyRequest(key: string, request: AgentRequest): void {
  void notifyAgentRequest(key, request, () => !useAgentRequests.getState().open.includes(request));
}
