import { ipc, type Message } from "@thock/ipc";
import { handoverName, handoverParts, handoverText } from "../handover";
import type { CitedChat } from "../pasted-text";
import { useChatStore } from "../store";
import { NOT_READ_YET, NOT_READABLE } from "./cited-chat";
import { newChatGrant } from "./chat-grants";
import { attachText } from "./deliver";
import i18n from "@thock/i18n";
import { fold, handoffGroups, type HandoffTarget } from "./targets";

/** Chats the `@` picker lists before anything is typed, and while typing. */
const SHOWN = 4;
const SHOWN_MATCHING = 5;
/** Messages read of a chat that is not open. */
const PAGE = 100;

/** The chats `@` can cite in the conversation `key`: never itself, nor one
 *  not started yet. Those at work come first, then this project's; while
 *  typing, only the titles with every word of it, best match first. Without
 *  `cited`, the ones the message already has. */
export function citableChats(
  input: Parameters<typeof handoffGroups>[0],
  key: string,
  query: string,
  untitled: string,
  cited: readonly (CitedChat | undefined)[] = [],
): HandoffTarget[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const isCited = (target: HandoffTarget) =>
    cited.some((chat) => chat?.engine === target.engine && chat.sessionId === target.sessionId);
  const targets = handoffGroups(input, query, { untitled, newChat: "" })
    .flatMap((group) => group.targets)
    .filter((target) => target.sessionId && target.key !== key && !isCited(target))
    // The groups also match on the project, which is not the name of a chat.
    .filter((target) => words.every((word) => fold(target.title).includes(word)));
  const typed = fold(query).trim().replace(/\s+/g, " ");
  const rank = (target: HandoffTarget) => {
    const at = typed ? fold(target.title).replace(/\s+/g, " ").indexOf(typed) : 0;
    return (at === 0 ? 0 : at > 0 ? 2 : 4) + (input.streaming[target.key] ? 0 : 1);
  };
  return targets.sort((a, b) => rank(a) - rank(b)).slice(0, query ? SHOWN_MATCHING : SHOWN);
}

/** Whether `query` names a chat that can be cited in the conversation `key`,
 *  again too: the list then has it among the attachments. */
export function namesChat(key: string, query: string): boolean {
  const { active, sessions, workspaces, archivedWorkspaces, streamingByKey } = useChatStore.getState();
  return citableChats(
    { active, openTabs: [], sessions, workspaces, archived: archivedWorkspaces, streaming: streamingByKey },
    key, query, i18n.t("chat.untitledSession"),
  ).length > 0;
}

/** Read by a model, whatever the language of the interface. */
function card(target: HandoffTarget, working: boolean, handle: string): string {
  return [
    "Another chat of the user, with another agent. You see only what is written here:",
    `- Title: ${target.title.replace(/\s+/g, " ")}`,
    `- Agent: ${target.engine}`,
    `- Session id: ${target.sessionId}`,
    `- Project: ${target.workspacePath}`,
    `- State: ${working ? "working" : "not working"} when it was cited`,
    `- To write to its agent, if the user wants that: the tool message_chat of iko-app, with chat "${handle}". It reaches the chat at once, working or not; there is nothing to look up first.`,
  ].join("\n");
}

/** Attaches a chat to the message being written in `key`: who it is at once,
 *  where it got as soon as its messages are read. Returns how to cite it. No
 *  model is asked, and the other chat is not told. */
export function citeChat(key: string, target: HandoffTarget): string {
  const store = useChatStore.getState();
  const chat = { engine: target.engine, sessionId: target.sessionId ?? "", workspacePath: target.workspacePath };
  const intro = card(target, Boolean(store.streamingByKey[target.key]), newChatGrant(chat));
  const { id, token } = attachText(key, handoverName(target.title), `${intro}\n\n${NOT_READ_YET}`, chat);
  const write = (text: string) => {
    const { composerAttachments, setComposerAttachments } = useChatStore.getState();
    const current = composerAttachments[key];
    // Sent or taken away in the meantime: nothing to complete.
    if (!current?.texts?.some((entry) => entry.id === id)) return;
    setComposerAttachments(key, { ...current, texts: current.texts.map((entry) => (entry.id === id ? { ...entry, text } : entry)) });
  };
  const fill = (messages: readonly Message[], fromStart: boolean) => {
    const meta = store.sessions.find((s) => s.engine === target.engine && s.sessionId === target.sessionId);
    const parts = handoverParts(messages, {
      workspacePath: target.workspacePath,
      firstRequest: fromStart ? undefined : meta?.preview,
    });
    write(handoverText(parts, intro) || intro);
  };
  const open = store.bySession[target.key];
  if (open?.messages?.length) fill(open.messages, open.nextBefore == null);
  else if (target.sessionId) {
    void ipc.loadSessionPage(target.engine, target.sessionId, PAGE).then(
      (page) => fill(page.messages, page.nextBefore == null),
      () => write(`${intro}\n\n${NOT_READABLE}`),
    );
  }
  return token;
}
