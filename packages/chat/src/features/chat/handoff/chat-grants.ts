import { readStoredJson, writeStored } from "@thock/ipc/storage";
import type { CitedChat } from "../pasted-text";

/**
 * Which chat an agent may write to (`message_chat`): the ones the user cited in
 * a message to it. Citing makes a handle nobody can guess; it opens the way
 * only once the user sends the message it is in. SECURITY.md, "What an agent
 * can do in Kitsubi's window".
 */

export interface ChatGrant {
  handle: string;
  target: CitedChat;
  /** The chat whose agent may use it: from the moment the message is sent. */
  from?: string;
  sender?: CitedChat;
  /** The user had stopped the target already when they cited it: citing it is
   *  asking for it. A stop that comes later holds the message back. */
  overStop?: boolean;
}

const STORAGE_KEY = "thock.chat.messageGrants";
/** The oldest are forgotten: citing the chat again makes a new one. */
const KEPT = 300;

/** Woken by the user: 0. By an agent the user woke: 1. That one may answer or
 *  pass it on; whoever it wakes is not to wake anybody. */
const MAX_HOPS = 2;
/** Messages a chat may write to others until the user writes in it again. */
const MAX_WRITTEN = 5;

let grants: ChatGrant[] = load();
/** What the chats at work were woken by. Nothing works across a restart. */
const turns = new Map<string, { hop: number; written: number }>();

function load(): ChatGrant[] {
  return readStoredJson(STORAGE_KEY, (value) =>
    Array.isArray(value)
      ? value.filter((grant): grant is ChatGrant => typeof grant?.handle === "string" && typeof grant?.target?.sessionId === "string")
      : null) ?? [];
}

function save(next: ChatGrant[]): void {
  grants = next.slice(-KEPT);
  writeStored(STORAGE_KEY, JSON.stringify(grants));
}

export function newChatGrant(target: CitedChat): string {
  const handle = `c-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  save([...grants, { handle, target }]);
  return handle;
}

/** The user sent `prompt` in the chat `from`: the chats cited in it can be
 *  written to from there. `stopped`: whether the user had stopped one. */
export function grantCited(prompt: string, from: string, sender: CitedChat, stopped: (target: CitedChat) => boolean): void {
  if (!prompt.includes('with chat "c-')) return;
  let changed = false;
  const next = grants.map((grant) => {
    if (grant.from !== undefined || !prompt.includes(`"${grant.handle}"`)) return grant;
    changed = true;
    return { ...grant, from, sender, ...(stopped(grant.target) ? { overStop: true } : {}) };
  });
  if (changed) save(next);
}

export function grantOf(handle: string): ChatGrant | undefined {
  return grants.find((grant) => grant.handle === handle && grant.from !== undefined);
}

/** Its stop was gone past once: the next one counts. */
export function stopCountsAgain(handle: string): void {
  if (grants.some((grant) => grant.handle === handle && grant.overStop)) {
    save(grants.map((grant) => (grant.handle === handle ? { ...grant, overStop: undefined } : grant)));
  }
}

/** A new chat got its session id. */
export function moveChatGrants(fromKey: string, toKey: string): void {
  if (fromKey === toKey) return;
  const turn = turns.get(fromKey);
  if (turn) {
    turns.delete(fromKey);
    turns.set(toKey, turn);
  }
  if (!grants.some((grant) => grant.from === fromKey)) return;
  const sessionId = toKey.slice(toKey.indexOf("/") + 1);
  save(grants.map((grant) =>
    grant.from === fromKey ? { ...grant, from: toKey, ...(grant.sender ? { sender: { ...grant.sender, sessionId } } : {}) } : grant));
}

/** A turn starts in `key`. `hop`: how many agents are between it and the user.
 *  `auto`: Kitsubi started it, so the user has not written again. */
export function noteTurn(key: string, hop: number, auto = false): void {
  turns.set(key, { hop, written: hop === 0 && !auto ? 0 : turns.get(key)?.written ?? 0 });
}

export function hopOf(key: string): number {
  return turns.get(key)?.hop ?? 0;
}

/** Whether the agent of `key` may wake another chat now. */
export function mayWrite(key: string): "yes" | "woken" | "often" {
  const { hop, written } = turns.get(key) ?? { hop: 0, written: 0 };
  if (hop >= MAX_HOPS) return "woken";
  return written >= MAX_WRITTEN ? "often" : "yes";
}

export function noteWritten(key: string): void {
  const { hop, written } = turns.get(key) ?? { hop: 0, written: 0 };
  turns.set(key, { hop, written: written + 1 });
}

/** Test helper: read the storage again. */
export function resetChatGrants(): void {
  grants = load();
  turns.clear();
}
