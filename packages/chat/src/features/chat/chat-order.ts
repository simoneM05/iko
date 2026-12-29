import { useSyncExternalStore } from "react";
import { readStoredJson, writeStored } from "@thock/ipc/storage";

/** The order the user gave the chats of a project, by dragging them in the
 *  sidebar. Only a look, so it stays with the interface, like their colors.
 *  A project without one lists them by last message (`sidebar-order.ts`). */
export interface ChatOrder {
  /** Row ids ("<engine>/<sessionId>"), first to last. */
  ids: readonly string[];
  /** When it was given: a chat not in it with a later message goes on top. */
  at: number;
}

export const CHAT_ORDER_STORAGE_KEY = "thock.chat.order";

/** By project id. */
export type ChatOrders = Readonly<Record<string, ChatOrder>>;

function isOrder(value: unknown): value is ChatOrder {
  if (!value || typeof value !== "object") return false;
  const { ids, at } = value as Partial<ChatOrder>;
  return Array.isArray(ids) && ids.every((id) => typeof id === "string") && typeof at === "number" && Number.isFinite(at);
}

function read(): ChatOrders {
  return (
    readStoredJson(CHAT_ORDER_STORAGE_KEY, (value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? (Object.fromEntries(Object.entries(value).filter(([, order]) => isOrder(order))) as ChatOrders)
        : null,
    ) ?? {}
  );
}

let snapshot = read();
const listeners = new Set<() => void>();

function publish(next: ChatOrders): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

function save(next: ChatOrders): void {
  writeStored(CHAT_ORDER_STORAGE_KEY, JSON.stringify(next));
  publish(next);
}

// Another window of the app wrote the same key.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === CHAT_ORDER_STORAGE_KEY) publish(read());
  });
}

export function chatOrder(projectId: string): ChatOrder | null {
  return snapshot[projectId] ?? null;
}

/** null = by last message again. */
export function setChatOrder(projectId: string, order: ChatOrder | null): void {
  const { [projectId]: before, ...others } = read();
  if (!order && !before) return;
  save(order ? { ...others, [projectId]: order } : others);
}

/** A deleted chat leaves nothing behind. */
export function forgetChatInOrders(id: string): void {
  const all = read();
  if (!Object.values(all).some((order) => order.ids.includes(id))) return;
  save(Object.fromEntries(Object.entries(all).map(([project, order]) => [project, { ...order, ids: order.ids.filter((other) => other !== id) }])));
}

export function useChatOrders(): ChatOrders {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
    () => snapshot,
  );
}
