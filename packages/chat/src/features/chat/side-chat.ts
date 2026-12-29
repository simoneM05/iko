import i18n from "@thock/i18n";
import type { Message } from "@thock/ipc";
import { sessionTitle } from "@thock/ipc/session-title";
import { sha256Hex } from "@thock/ipc/sha256";
import { composePrompt, type AttachmentRef } from "./attachment-refs";
import { engineSupportsFork } from "./fork";
import { handoverName, handoverParts, handoverText } from "./handover";
import { attachText } from "./handoff/deliver";
import { showNewChat } from "./new-chat-cue";
import { newPastedText, type PastedText } from "./pasted-text";
import { setSingleUse } from "./single-use";
import { composerBridgeRef } from "./split/composer-bridge";
import { emptyLike, setNextOpenMode } from "./split/store";
import { useChatStore } from "./store";
import { sessionKey, type ActiveSession } from "./store/persistence";

/**
 * `/btw`: a second chat beside this one, which goes on by itself. It knows
 * where the first one got and has its agent and tools, and nothing said in it
 * enters the first. Where the engine can copy a conversation it is a copy, up
 * to the last finished turn; elsewhere a new chat that reads the main points.
 */

const keyOf = (session: ActiveSession) => sessionKey(session.engine, session.sessionId, session.workspacePath);

/** Read by a model, whatever the language of the interface. */
const ASIDE =
  "This is a side chat the user opened from the chat named above, which goes on without you in the same folder. What was said there is background: do not go on with its tasks. Do what the user asks here, and change files only if they ask for it here.";

/** The rows up to the turn being written, and that turn. */
function finishedTurns(messages: readonly Message[], streaming: boolean): [Message[], Message[]] {
  const at = streaming ? messages.findLastIndex((row) => row.role === "user") : messages.length;
  const cut = at < 0 ? 0 : at;
  return [messages.slice(0, cut), messages.slice(cut)];
}

/** Which turn the copy ends with; null is the whole conversation. */
function anchorOf(finished: readonly Message[], going: readonly Message[]) {
  const last = finished.findLast((row) => row.role === "user");
  if (!last?.text) return undefined;
  return {
    userTextSha256: sha256Hex(last.text),
    seqHint: last.seq,
    tailOccurrence: going.filter((row) => row.role === "user" && row.text === last.text).length,
  };
}

async function copyOf(source: ActiveSession, finished: Message[], going: Message[], streaming: boolean): Promise<ActiveSession | null> {
  if (!source.sessionId || !engineSupportsFork(source.engine)) return null;
  const anchor = streaming ? anchorOf(finished, going) : null;
  if (anchor === undefined) return null;
  return useChatStore.getState().forkSession(source.engine, source.sessionId, source.workspacePath, anchor, {
    beforeOpen: () => setNextOpenMode("beside"),
    quiet: true,
  });
}

function emptyBeside(source: ActiveSession): ActiveSession {
  const like = emptyLike(source);
  setNextOpenMode("beside");
  useChatStore.getState().startNewChat(source.workspacePath, source.engine);
  const key = keyOf(like);
  useChatStore.setState((s) => ({
    active: like,
    openTabs: s.openTabs.map((tab) => (keyOf(tab) === key ? like : tab)),
  }));
  return like;
}

export interface Aside {
  question: string;
  refs: readonly AttachmentRef[];
  texts: readonly PastedText[];
  images: readonly string[];
}

/** Why a side chat cannot be opened now, or null. */
export function sideChatRefusal(source: ActiveSession): "chat.btw.empty" | "chat.btw.starting" | null {
  const { bySession, streamingByKey } = useChatStore.getState();
  const started = (key: string) => Boolean(streamingByKey[key] || bySession[key]?.messages.length);
  if (source.sessionId === null) return started(keyOf(source)) ? "chat.btw.starting" : "chat.btw.empty";
  // The one new chat of the project, on its way to become a conversation.
  return !engineSupportsFork(source.engine) && started(keyOf({ ...source, sessionId: null })) ? "chat.btw.starting" : null;
}

export async function openSideChat(source: ActiveSession, { question, refs, texts, images }: Aside): Promise<void> {
  const store = useChatStore.getState();
  const from = keyOf(source);
  const { messages = [], nextBefore } = store.bySession[from] ?? {};
  const meta = store.sessions.find((s) => s.engine === source.engine && s.sessionId === source.sessionId);
  const streaming = Boolean(store.streamingByKey[from]);
  const [finished, going] = finishedTurns(messages, streaming);

  const copy = await copyOf(source, finished, going, streaming);
  const chat = copy ?? emptyBeside(source);
  const key = keyOf(chat);
  setSingleUse(key, true);

  // A copy has the finished turns; the one being written is told in words.
  const parts = handoverParts(copy ? going : messages, {
    workspacePath: source.workspacePath,
    firstRequest: copy || nextBefore == null ? undefined : meta?.preview,
  });
  const note = handoverText(parts, copy && parts.length ? `${ASIDE}\n\nWhat it is working on now:` : ASIDE) || ASIDE;
  const name = handoverName((meta && sessionTitle(meta, "")) || i18n.t("chat.untitledSession"));
  const about = { engine: source.engine, sessionId: source.sessionId ?? "", workspacePath: source.workspacePath };

  if (question) {
    const attached: PastedText = { ...newPastedText(note), name: freeAmong(name, refs), chat: about };
    const cited: AttachmentRef = { kind: "text", id: attached.id, name: attached.name!, token: `[${attached.name}]`, chat: about };
    const prompt = composePrompt(`${question} ${cited.token}`, [cited, ...refs], [attached, ...texts]);
    void useChatStore.getState().send(prompt, [...images], undefined, chat);
  } else {
    const { token } = attachText(key, name, note, about);
    const { drafts, setDraft } = useChatStore.getState();
    setDraft(key, `${token} ${drafts[key] ?? ""}`);
  }
  showNewChat(composerBridgeRef, null);
}

/** Two things with one name would be one reference. */
function freeAmong(name: string, refs: readonly AttachmentRef[]): string {
  const taken = new Set(refs.map((ref) => ref.name));
  let free = name;
  for (let n = 2; taken.has(free); n += 1) free = `${name} (${n})`;
  return free;
}
