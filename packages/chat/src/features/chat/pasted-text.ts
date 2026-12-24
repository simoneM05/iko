/**
 * Long pastes travel beside the typed message instead of filling the field:
 * a chip in the composer, a tagged block in the prompt, a chip again in the
 * sent bubble. The tag carries an id, so text that contains the closing tag
 * of another block cannot end this one.
 */

export interface PastedText {
  id: string;
  text: string;
  /** The handover of another chat, not something the user pasted. */
  summary?: boolean;
}

/** From here a paste reads better as a chip. */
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

/** The prompt to send. `lead` opens a message with nothing typed: it is what
 *  the chat list shows as title. */
export function withPastedTexts(typed: string, texts: readonly PastedText[], lead: string): string {
  if (texts.length === 0) return typed;
  const blocks = texts.map(({ id, text, summary }) =>
    [
      `<pasted_text id="${id}" lines="${lineCount(text)}"${summary ? ' kind="summary"' : ""}>`,
      text,
      `</pasted_text id="${id}">`,
    ].join("\n"),
  );
  return [typed.trim() ? typed : lead, ...blocks].join("\n\n");
}

const BLOCK =
  /(?:\r?\n){0,2}<pasted_text id="([\w-]+)" lines="\d+"( kind="summary")?>\r?\n([\s\S]*?)\r?\n<\/pasted_text id="\1">/g;

/** A sent message back into what was typed and what was pasted. */
export function splitPastedTexts(prompt: string): { text: string; texts: PastedText[] } {
  if (!prompt.includes("<pasted_text id=")) return { text: prompt, texts: [] };
  const texts: PastedText[] = [];
  const text = prompt.replace(BLOCK, (_block, id: string, summary: string | undefined, body: string) => {
    texts.push(summary ? { id, text: body, summary: true } : { id, text: body });
    return "";
  });
  return { text, texts };
}
