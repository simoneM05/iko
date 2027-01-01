import i18n from "@thock/i18n";
import { sessionTitle } from "@thock/ipc/session-title";
import { useChatStore } from "../store";
import { sessionKey } from "../store/persistence";
import { agentMessage } from "./agent-message";
import { grantOf, hopOf, mayWrite, noteWritten, stopCountsAgain } from "./chat-grants";

/**
 * `message_chat`: an agent writes to a chat the user cited to it. The other
 * chat need not be working nor open: Kitsubi starts its turn, out of sight. What
 * is answered goes to the agent, so it is in English.
 */

const WHY_QUEUED = {
  working: "that chat is working: it reads the message when its turn ends",
  behind: "other messages wait there before it",
  stopped: "the user stopped that chat: the message leaves when they go on there",
  plan: "that chat has a plan the user has to look at first",
  slot: "as many agents as the user allows are working: it leaves when one ends",
  spend: "that chat reached the spending limit the user set: only they can send it",
  slow: "Kitsubi is still looking whether that chat may start",
} as const;

export type QueuedWhy = keyof typeof WHY_QUEUED;
export type Delivery = { state: "delivered" } | { state: "queued"; why: QueuedWhy } | { state: "starting" } | { state: "failed"; error: string };

export async function messageChat(handle: string, message: string): Promise<string> {
  const text = message.trim();
  if (!text) throw new Error("Not delivered: the message is empty.");
  const grant = grantOf(handle);
  if (!grant?.from) {
    throw new Error("Not delivered: chat is not one the user cited to you. It is the value written with a cited chat; if there is none, ask the user to cite the chat with @ in a message.");
  }
  const { target, from } = grant;
  const store = useChatStore.getState();
  const key = sessionKey(target.engine, target.sessionId, target.workspacePath);
  if (key === from) throw new Error("Not delivered: that is this chat.");
  if (store.archivedSessionKeys[key]) throw new Error("Not delivered: that chat is archived. The user can bring it back.");
  const meta = store.sessions.find((session) => session.engine === target.engine && session.sessionId === target.sessionId);
  if (!meta) throw new Error("Not delivered: that chat no longer exists.");
  const engine = store.engines.find((each) => each.id === target.engine);
  if (!engine?.enabled || !engine.available) throw new Error(`Not delivered: ${target.engine} is turned off or not installed.`);
  const may = mayWrite(from);
  if (may === "woken") {
    throw new Error("Not delivered: another agent started this turn, and agents must not keep waking each other. Write your answer here and end your turn: the user decides.");
  }
  if (may === "often") {
    throw new Error("Not delivered: you wrote to other chats many times since the user last wrote here. Tell the user, and go on after they answer.");
  }
  const own = store.sessions.find((session) => sessionKey(session.engine, session.sessionId, session.workspacePath) === from);
  const name = own ? sessionTitle(own, i18n.t("chat.untitledSession")) : i18n.t("chat.untitledSession");
  const sender = grant.sender ?? { engine: "", sessionId: "", workspacePath: "" };
  // A handle is of the chat it was given to: it does not travel.
  const prompt = agentMessage(text.replace(/\bc-[0-9a-f]{16}\b/g, "(removed)"), { chat: sender, name });
  noteWritten(from);
  const done = await store.sendFromChat(
    { engine: target.engine, sessionId: target.sessionId, workspacePath: meta.workspacePath || target.workspacePath },
    prompt,
    hopOf(from) + 1,
    grant.overStop === true,
  );
  if (done.state === "failed") throw new Error(`Not delivered: ${done.error}`);
  if (done.state === "queued") {
    return `Queued, not read yet: ${WHY_QUEUED[done.why]}. Do not send it again. It waits as long as Kitsubi stays open.`;
  }
  stopCountsAgain(handle);
  if (done.state === "starting") {
    return "Not known yet: Kitsubi is starting that chat with the message, and it is taking long. Do not send it again. If the chat cannot start, the reason is shown there: tell the user to look at it.";
  }
  return "Delivered: that chat is working on it now. Its answer stays there, for the user: it does not come back to you by itself, so do not wait for it.";
}
