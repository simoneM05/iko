import { useSyncExternalStore } from "react";
import { readStoredJson, writeStored } from "@thock/ipc/storage";

/**
 * Single-use chats: the ones opened for one task and not worth keeping.
 * Closing the tab of one deletes the conversation, after a question that also
 * offers to keep it (split/store.ts, SingleUseCloseDialog). Nothing else ever
 * deletes it: not a restart, not another chat opened in its place.
 */

export const SINGLE_USE_STORAGE_KEY = "thock.chat.singleUse";

function read(): readonly string[] {
  return (
    readStoredJson(SINGLE_USE_STORAGE_KEY, (value) =>
      Array.isArray(value) ? value.filter((key): key is string => typeof key === "string") : null,
    ) ?? []
  );
}

let snapshot = read();
const listeners = new Set<() => void>();

function publish(next: readonly string[]): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

function save(next: readonly string[]): void {
  writeStored(SINGLE_USE_STORAGE_KEY, JSON.stringify(next));
  publish(next);
}

// Another window of the app wrote the same key.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === SINGLE_USE_STORAGE_KEY) publish(read());
  });
}

export function isSingleUse(sessionKey: string): boolean {
  return snapshot.includes(sessionKey);
}

export function setSingleUse(sessionKey: string, on: boolean): void {
  if (!sessionKey || isSingleUse(sessionKey) === on) return;
  const others = read().filter((key) => key !== sessionKey);
  save(on ? [...others, sessionKey] : others);
}

/** A new chat got its session id, or another engine: the choice follows it,
 *  and the next new chat of the project starts as a normal one. */
export function migrateSingleUse(fromKey: string, toKey: string): void {
  if (!toKey || fromKey === toKey || !isSingleUse(fromKey)) return;
  save([...read().filter((key) => key !== fromKey && key !== toKey), toKey]);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSingleUse(sessionKey: string): boolean {
  return useSyncExternalStore(subscribe, () => isSingleUse(sessionKey), () => false);
}

/** Every single-use chat, for the lists. */
export function useSingleUseKeys(): readonly string[] {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}

/** Test helper: read the storage again. */
export function resetSingleUse(): void {
  publish(read());
}
