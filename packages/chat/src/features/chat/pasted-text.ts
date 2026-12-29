/**
 * Long pastes travel beside the typed message instead of filling the field:
 * a sheet of the pile in the composer, a tagged block in the prompt, a sheet
 * again in the sent bubble (attachment-refs.ts). The tag carries an id, so
 * text that contains the closing tag of another block cannot end this one.
 */

import type { Handover } from "./handover";

/** Another chat, cited with `@`: its words are for the agent, the page shows
 *  its name only. */
export interface CitedChat {
  engine: string;
  sessionId: string;
  workspacePath: string;
}

export interface PastedText {
  id: string;
  text: string;
  /** Its short name, once sent: the sentence cites it. */
  name?: string;
  /** The handover of another chat, not something the user pasted. */
  summary?: boolean;
  /** What the handover is made of, until it is sent. */
  handover?: Handover;
  /** The chat this is about, when the user cited one. */
  chat?: CitedChat;
}

/** From here (and unless Settings says to leave long texts in the field) a
 *  paste reads better as an attachment. */
export const LONG_PASTE_LINES = 40;
export const LONG_PASTE_CHARS = 4000;

export function isLongPaste(text: string): boolean {
  return text.length >= LONG_PASTE_CHARS || lineCount(text) >= LONG_PASTE_LINES;
}

export function lineCount(text: string): number {
  return text.replace(/\r?\n$/, "").split("\n").length;
}

export function newPastedText(text: string, summary = false): PastedText {
  const id = crypto.randomUUID().slice(0, 8);
  return summary ? { id, text, summary } : { id, text };
}

/** In a quoted attribute, on one line. */
const encoded = (value: string) => value.replace(/[%"<>\r\n]/g, encodeURIComponent);

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    // Not written by `encoded`: it is what it says.
    return value;
  }
}

function kindOf({ chat, summary }: PastedText): string {
  if (chat) return ` kind="chat" chat="${encoded(`${chat.engine}/${chat.sessionId}`)}" project="${encoded(chat.workspacePath)}"`;
  return summary ? ' kind="summary"' : "";
}

function chatOf(id: string | undefined, project: string | undefined): CitedChat | undefined {
  const [engine, ...session] = decoded(id ?? "").split("/");
  return engine && session.length > 0
    ? { engine, sessionId: session.join("/"), workspacePath: decoded(project ?? "") }
    : undefined;
}

/** The prompt to send. `lead` opens a message with nothing typed: it is what
 *  the chat list shows as title. */
export function withPastedTexts(typed: string, texts: readonly PastedText[], lead: string): string {
  if (texts.length === 0) return typed;
  const blocks = texts.map((pasted) => {
    const { id, text, name } = pasted;
    return [
      `<pasted_text id="${id}" lines="${lineCount(text)}"${kindOf(pasted)}${name ? ` name="${name}"` : ""}>`,
      text,
      `</pasted_text id="${id}">`,
    ].join("\n");
  });
  return [typed.trim() ? typed : lead, ...blocks].join("\n\n");
}

const BLOCK =
  /(?:\r?\n){0,2}<pasted_text id="([\w-]+)" lines="\d+"( kind="summary")?(?: kind="chat" chat="([^"\n]*)" project="([^"\n]*)")?(?: name="([^"\n]*)")?>\r?\n([\s\S]*?)\r?\n<\/pasted_text id="\1">/g;

/** A sent message back into what was typed and what was pasted. */
export function splitPastedTexts(prompt: string): { text: string; texts: PastedText[] } {
  if (!prompt.includes("<pasted_text id=")) return { text: prompt, texts: [] };
  const texts: PastedText[] = [];
  const text = prompt.replace(BLOCK, (
    _block, id: string, summary: string | undefined, session: string | undefined, project: string | undefined, name: string | undefined, body: string,
  ) => {
    const chat = chatOf(session, project);
    texts.push({ id, text: body, ...(name ? { name } : {}), ...(summary ? { summary: true } : {}), ...(chat ? { chat } : {}) });
    return "";
  });
  return { text, texts };
}

/** A sent message as the index of all chats keeps it: everything but the
 *  cited chats (`without_cited_chats` in thock-history). */
export function indexedText(prompt: string): string {
  if (!prompt.includes("<pasted_text id=")) return prompt;
  return prompt.replace(BLOCK, (block, _id, _summary, session: string | undefined) => (session === undefined ? block : ""));
}
