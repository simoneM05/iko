/** From a settings page into a chat. */
import { sessionKey, workbenchSession } from "@thock/workbench/session";
import { selectSelectedBot, type SelectedBot } from "@thock/agents/features/bots/selected-bot";

const toChat = () => { window.location.hash = "#/"; };

/** Put a text in the chat that is open in this project, or in a new one, after
 *  what was already being written there. It is not sent. */
export function putInChat(root: string, text: string) {
  if (workbenchSession().active?.workspacePath !== root) workbenchSession().startNewChat(root);
  const { active, drafts, setDraft } = workbenchSession();
  if (active?.workspacePath === root) {
    const key = sessionKey(active.engine, active.sessionId, active.workspacePath);
    const written = drafts[key]?.trimEnd();
    setDraft(key, written ? `${written}\n${text}` : text);
  }
  toChat();
}

/** A new chat with this agent already called. The engine is the one it asks
 *  for, or the one new chats start with. */
export function startChatWith(root: string, bot: SelectedBot, engine?: string) {
  // The agent is set once the chat is there: with the project's engine missing
  // the app asks first, and the user may say no.
  workbenchSession().startNewChat(root, engine, () => selectSelectedBot(root, null, bot));
  toChat();
}
