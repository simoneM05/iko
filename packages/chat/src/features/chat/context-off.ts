import { useSyncExternalStore } from "react";
import { readStoredJson, writeStored } from "@thock/ipc/storage";

/**
 * Skills and MCP servers switched off for one conversation (context map).
 * They ride every send of that conversation; the project-wide list lives in
 * the CLI's own files.
 */

export const CONTEXT_OFF_STORAGE_KEY = "thock.chat.contextOffBySession";

export interface ContextOff {
  skills: string[];
  mcp: string[];
}

export type SwitchKind = "skill" | "mcp";

export const NOTHING_OFF: ContextOff = Object.freeze({ skills: [], mcp: [] }) as ContextOff;

type Stored = Record<string, ContextOff>;

const names = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((name): name is string => typeof name === "string") : [];

function read(): Stored {
  return (
    readStoredJson(CONTEXT_OFF_STORAGE_KEY, (value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return null;
      const result: Stored = {};
      for (const [key, entry] of Object.entries(value as Record<string, Record<string, unknown> | null>)) {
        const off = { skills: names(entry?.skills), mcp: names(entry?.mcp) };
        if (off.skills.length + off.mcp.length > 0) result[key] = off;
      }
      return result;
    }) ?? {}
  );
}

let snapshot = read();
const listeners = new Set<() => void>();

function publish(next: Stored): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

function save(next: Stored): void {
  writeStored(CONTEXT_OFF_STORAGE_KEY, JSON.stringify(next));
  publish(next);
}

// Another window of the app wrote the same key.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === CONTEXT_OFF_STORAGE_KEY) publish(read());
  });
}

export function getContextOff(sessionKey: string): ContextOff {
  return snapshot[sessionKey] ?? NOTHING_OFF;
}

export function switchContextItem(sessionKey: string, kind: SwitchKind, name: string, on: boolean): void {
  if (!sessionKey) return;
  const all = read();
  const current = all[sessionKey] ?? NOTHING_OFF;
  const list = kind === "skill" ? "skills" : "mcp";
  const rest = current[list].filter((entry) => entry !== name);
  const next = { ...current, [list]: on ? rest : [...rest, name] };
  const { [sessionKey]: _previous, ...others } = all;
  // An empty list is not kept: the record only grows with real choices.
  save(next.skills.length + next.mcp.length > 0 ? { ...others, [sessionKey]: next } : others);
}

/** A new chat got its session id: its choices follow it. */
export function migrateContextOff(fromKey: string, toKey: string): void {
  if (!fromKey || !toKey || fromKey === toKey) return;
  const { [fromKey]: pending, ...others } = read();
  if (!pending) return;
  save({ ...others, [toKey]: others[toKey] ?? pending });
}

export function useContextOff(sessionKey: string): ContextOff {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => getContextOff(sessionKey),
    () => NOTHING_OFF,
  );
}
