import { create } from "zustand";

/**
 * "Pass to agent": a file, or a piece of text from a file, a diff or the
 * terminal, goes into the message box of a conversation. Whoever has something
 * to pass calls `passToAgent`; the chat asks which conversation and delivers it
 * (packages/chat/src/features/chat/handoff). Nothing is ever sent by itself.
 */
export type HandoffItem =
  | { kind: "file"; path: string }
  /** `name` is the chip ("order.ts:13-16"); `text` is what the agent reads. */
  | { kind: "text"; name: string; text: string };

export interface HandoffRequest {
  item: HandoffItem;
  /** Where the user asked, in window coordinates: the list opens there. */
  at: { x: number; y: number };
}

export const useHandoff = create<{ request: HandoffRequest | null }>(() => ({ request: null }));

/** Asks which conversation gets `item`, next to `from` (a control or a point). */
export function passToAgent(item: HandoffItem, from: Element | { x: number; y: number }): void {
  let at: HandoffRequest["at"];
  if (from instanceof Element) {
    const box = from.getBoundingClientRect();
    at = { x: box.left, y: box.bottom + 6 };
  } else at = { x: from.x, y: from.y };
  useHandoff.setState({ request: { item, at } });
}

export function closeHandoff(): void {
  useHandoff.setState({ request: null });
}

/** Lines of a file as an item: the chip is "order.ts:13-16", and the text says
 *  which file and lines it comes from. */
export function linesItem(path: string, from: number, to: number, text: string): HandoffItem {
  const lines = from === to ? `${from}` : `${from}-${to}`;
  const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
  return { kind: "text", name: `${name}:${lines}`, text: `${path}:${lines}\n\n${text}` };
}
