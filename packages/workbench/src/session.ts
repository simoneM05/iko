/**
 * Contesto workspace/sessione del banco di lavoro (biglietto #53).
 *
 * Lo stato vero vive ancora nello store della chat (useChatStore): qui c'è la
 * sua faccia stretta, quella che servono ai domini sotto la chat (files, git,
 * mcp, terminal…). La chat la collega all'avvio con `bindWorkbenchSession`;
 * i domini leggono con `useWorkbenchSession` / `workbenchSession()` e non
 * importano più la chat.
 *
 * Finché nessuno ha collegato una sorgente (test di un dominio da solo) si
 * legge uno stato vuoto e le azioni non fanno nulla.
 */
import { useSyncExternalStore } from "react";
import type { SessionMeta, Workspace } from "@thock/ipc";

/** Chiave di una scheda: sessione nativa o bozza non ancora creata. */
export function sessionKey(engine: string, sessionId: string | null, workspacePath: string) {
  return sessionId ? `${engine}/${sessionId}` : `new:${engine}:${workspacePath}`;
}

/** La scheda attiva (o una scheda aperta) come la vedono i domini. */
export interface WorkbenchSessionRef {
  engine: string;
  /** null => bozza: la sessione non esiste ancora. */
  sessionId: string | null;
  workspacePath: string;
}

/** Stato di caricamento di una conversazione già aperta. */
export interface WorkbenchConversationState {
  loading: boolean;
  streaming: boolean;
}

export interface WorkbenchSessionState {
  active: WorkbenchSessionRef | null;
  /** Le schede aperte (sessioni e bozze). */
  openTabs: WorkbenchSessionRef[];
  workspaces: Workspace[];
  archivedWorkspaces: string[];
  sessions: SessionMeta[];
  drafts: Record<string, string>;
  bySession: Record<string, WorkbenchConversationState>;
  streamingByKey: Record<string, true>;

  setDraft(key: string, text: string): void;
  /** Inserisce una menzione di file nel compositore attivo. */
  requestMention(path: string): void;
  reloadSession(session: SessionMeta): Promise<void>;
  refreshWorkspaces(): Promise<void>;
  removeWorkspace(id: string): Promise<void>;
  setWorkspaceArchived(workspaceId: string, archived: boolean): Promise<void>;
  startNewChat(workspacePath: string, engineOverride?: string, onOpened?: () => void): void;
}

/** La sorgente dello stato: in produzione è useChatStore (zustand). */
export interface WorkbenchSessionSource {
  getState(): WorkbenchSessionState;
  subscribe(listener: (state: WorkbenchSessionState, previous: WorkbenchSessionState) => void): () => void;
}

const noop = () => {};
const resolved = () => Promise.resolve();
const EMPTY: WorkbenchSessionState = {
  active: null,
  openTabs: [],
  workspaces: [],
  archivedWorkspaces: [],
  sessions: [],
  drafts: {},
  bySession: {},
  streamingByKey: {},
  setDraft: noop,
  requestMention: noop,
  reloadSession: resolved,
  refreshWorkspaces: resolved,
  removeWorkspace: resolved,
  setWorkspaceArchived: resolved,
  startNewChat: noop,
};
const EMPTY_SOURCE: WorkbenchSessionSource = { getState: () => EMPTY, subscribe: () => noop };

let source: WorkbenchSessionSource = EMPTY_SOURCE;
let focusComposer: () => void = noop;
let actionErrorReporter: (message: string) => void = noop;

/** Collega la sorgente dello stato (la chat lo fa quando crea il suo store). */
export function bindWorkbenchSession(next: WorkbenchSessionSource): void {
  source = next;
}

/** Lo stato corrente, fuori da React. */
export function workbenchSession(): WorkbenchSessionState {
  return source.getState();
}

/** Ascolta i cambi di stato, fuori da React. */
export function subscribeWorkbenchSession(
  listener: (state: WorkbenchSessionState, previous: WorkbenchSessionState) => void,
): () => void {
  return source.subscribe(listener);
}

/** Hook: legge una parte dello stato. Il selettore deve restituire valori
 *  stabili (primitivi o riferimenti già presenti nello stato), come con zustand. */
export function useWorkbenchSession<T>(selector: (state: WorkbenchSessionState) => T): T {
  const read = () => selector(source.getState());
  return useSyncExternalStore((onChange) => source.subscribe(onChange), read, read);
}

/** Registra come si porta il fuoco sul compositore (lo fa la chat). */
export function bindComposerFocus(next: () => void): void {
  focusComposer = next;
}

/** Porta il fuoco sul compositore appena è visibile (es. dopo aver citato un file). */
export function focusWorkbenchComposer(): void {
  focusComposer();
}

/** Registra dove finiscono gli errori delle azioni (la chat li mostra nel suo banner). */
export function bindActionErrorReporter(next: (message: string) => void): void {
  actionErrorReporter = next;
}

/** Mostra un errore di un'azione all'utente (banner della chat). */
export function reportActionError(message: string): void {
  actionErrorReporter(message);
}
