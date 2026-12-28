import { useSyncExternalStore } from "react";
import { readStoredJson, writeStored } from "@thock/ipc/storage";

/** The color the user gave a chat, to spot it in the sidebar. Only a look, so
 *  it stays with the interface (tints: `[data-chat-color]` in kit/tokens.css). */

export const CHAT_COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "violet", "pink"] as const;
export type ChatColor = (typeof CHAT_COLORS)[number];

export const CHAT_COLOR_STORAGE_KEY = "thock.chat.colors";

type Stored = Readonly<Record<string, ChatColor>>;

const isColor = (value: unknown): value is ChatColor => (CHAT_COLORS as readonly unknown[]).includes(value);

function read(): Stored {
  return (
    readStoredJson(CHAT_COLOR_STORAGE_KEY, (value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? (Object.fromEntries(Object.entries(value).filter(([, color]) => isColor(color))) as Stored)
        : null,
    ) ?? {}
  );
}

let snapshot = read();
const listeners = new Set<() => void>();

function publish(next: Stored): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

// Another window of the app wrote the same key.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === CHAT_COLOR_STORAGE_KEY) publish(read());
  });
}

/** `id` is the row's: "<engine>/<sessionId>". */
export function chatColor(id: string): ChatColor | null {
  return snapshot[id] ?? null;
}

export function setChatColor(id: string, color: ChatColor | null): void {
  if (!id || chatColor(id) === color) return;
  const { [id]: _, ...others } = read();
  const next = color ? { ...others, [id]: color } : others;
  writeStored(CHAT_COLOR_STORAGE_KEY, JSON.stringify(next));
  publish(next);
}

export function useChatColor(id: string | undefined): ChatColor | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (id ? chatColor(id) : null),
    () => null,
  );
}
