import { ipc, type Message } from "@thock/ipc";
import { handoverName, handoverParts, handoverText } from "../handover";
import { useChatStore } from "../store";
import { attachText } from "./deliver";
import { handoffGroups, type HandoffTarget } from "./targets";

/** Chats the `@` picker lists before anything is typed, and while typing. */
const SHOWN = 4;
const SHOWN_MATCHING = 5;
/** Messages read of a chat that is not open. */
const PAGE = 100;

/** The chats `@` can cite in the conversation `key`: never itself, nor one
 *  not started yet. Those at work come first, then this project's. */
export function citableChats(
  input: Parameters<typeof handoffGroups>[0],
  key: string,
  query: string,
  untitled: string,
): HandoffTarget[] {
  const targets = handoffGroups(input, query, { untitled, newChat: "" })
    .flatMap((group) => group.targets)
    .filter((target) => target.sessionId && target.key !== key);
  const working = (target: HandoffTarget) => (input.streaming[target.key] ? 0 : 1);
  return targets.sort((a, b) => working(a) - working(b)).slice(0, query ? SHOWN_MATCHING : SHOWN);
}

/** Read by a model, whatever the language of the interface. */
function card(target: HandoffTarget, working: boolean): string {
  return [
    "Another chat of the user, with another agent. You see only what is written here:",
    `- Title: ${target.title.replace(/\s+/g, " ")}`,
    `- Agent: ${target.engine}`,
    `- Session id: ${target.sessionId}`,
    `- Project: ${target.workspacePath}`,
    `- State: ${working ? "working" : "not working"} when it was cited`,
  ].join("\n");
}

/** Attaches a chat to the message being written in `key`: who it is at once,
 *  where it got as soon as its messages are read. Returns how to cite it. No
 *  model is asked, and the other chat is not told. */
export function citeChat(key: string, target: HandoffTarget): string {
  const store = useChatStore.getState();
  const intro = card(target, Boolean(store.streamingByKey[target.key]));
  const { id, token } = attachText(key, handoverName(target.title), `${intro}\n\nIts messages had not been read yet when this was sent.`);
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
      () => write(`${intro}\n\nIts messages could not be read.`),
    );
  }
  return token;
}
