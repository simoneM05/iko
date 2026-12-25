import { ipc } from "@thock/ipc";
import { listenTerminalOutput } from "@thock/ipc/events";
import { newId } from "@thock/ipc/id";

/**
 * Backend PTY sessions outlive their xterm view (dock collapse and tab
 * switches remount the view). Output accumulates here in between so nothing
 * is lost; a (re)mounting view replays the backlog. Module-level on purpose:
 * these mutate at PTY frequency and must never go through React state.
 */
const MAX_BUFFER_CHARS = 200_000;

const buffers = new Map<string, string>();
const writers = new Map<string, (data: string) => void>();
const openSessions = new Set<string>();
/** The word only our shell's marks carry (crates/thock-terminal/src/integration.rs),
 *  for the terminals opened with one. */
const nonces = new Map<string, string>();
const observers = new Map<string, TerminalObserver>();
let listening: Promise<void> | null = null;

/** Follows one session whether a view is mounted or not (blocks/session.ts). */
export interface TerminalObserver {
  output: (data: string) => void;
  /** The shell ended by itself. */
  exited: () => void;
  /** A view gave the terminal another size. */
  resized: (cols: number, rows: number) => void;
  /** The tab was closed: nothing about this session is kept. */
  closed: () => void;
}

/** One global `terminal://output` subscription; idempotent. */
export function ensureTerminalOutputListener(): void {
  void terminalOutputReady().catch(() => {});
}

/** Resolves once output is being received: a shell opened before that could
 *  print its first lines to nobody. */
export function terminalOutputReady(): Promise<void> {
  return (listening ??= listenTerminalOutput((chunks) => {
    for (const { id, data, exited } of chunks) {
      if (exited) {
        openSessions.delete(id);
        observers.get(id)?.exited();
        continue;
      }
      const next = (buffers.get(id) ?? "") + data;
      buffers.set(
        id,
        next.length > MAX_BUFFER_CHARS ? next.slice(next.length - MAX_BUFFER_CHARS) : next,
      );
      writers.get(id)?.(data);
      observers.get(id)?.output(data);
    }
  }).then(
    () => undefined,
    (error: unknown) => {
      listening = null;
      throw error;
    },
  ));
}

const MARKS = /\x1b\](?:133|633);[^\x07\x1b]*(?:\x07|\x1b\\)/g;

/** Buffered output for replay on view (re)mount, without the marks of the
 *  shell integration: callers also measure how much a program has printed. */
export function terminalBacklog(id: string): string {
  const raw = buffers.get(id) ?? "";
  return nonces.has(id) ? raw.replace(MARKS, "") : raw;
}

/** The same with the marks. */
export function markedBacklog(id: string): string {
  return buffers.get(id) ?? "";
}

/** One word per tab, kept if its shell is started again. */
export function terminalNonce(id: string): string {
  let nonce = nonces.get(id);
  if (!nonce) nonces.set(id, (nonce = newId().replaceAll("-", "").toLowerCase()));
  return nonce;
}

/** Opens the shell of a tab asking it to mark its commands; true when it does. */
export async function openTerminalSession(args: { id: string; cwd: string; cols: number; rows: number }): Promise<boolean> {
  return (await ipc.terminalOpen({ ...args, nonce: terminalNonce(args.id) })) === true;
}

export function setTerminalObserver(id: string, observer: TerminalObserver): void {
  observers.set(id, observer);
}

export function noteTerminalSize(id: string, cols: number, rows: number): void {
  observers.get(id)?.resized(cols, rows);
}

/** Drop all frontend state for a session (tab closed / workspace removed). */
export function clearTerminalSessionState(id: string): void {
  const observer = observers.get(id);
  observers.delete(id);
  observer?.closed();
  buffers.delete(id);
  writers.delete(id);
  nonces.delete(id);
  openSessions.delete(id);
}

/** Register the live xterm writer for a session; `null` unregisters. */
export function setTerminalWriter(id: string, writer: ((data: string) => void) | null): void {
  if (writer) writers.set(id, writer);
  else writers.delete(id);
}

export function markTerminalOpened(id: string): void {
  openSessions.add(id);
}

export function markTerminalClosed(id: string): void {
  openSessions.delete(id);
}

/** Whether the backend confirmed a live PTY for this id. */
export function hasTerminalSession(id: string): boolean {
  return openSessions.has(id);
}
