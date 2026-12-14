import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
import type { ActiveSession } from "@thock/chat/features/chat/store";

/**
 * Avvia un turno di chat per conto del server MCP (desktop-requests.ts).
 *
 * Il turno passa dalla pipeline della chat dell'app: la sessione compare
 * subito nella barra laterale (in esecuzione), si apre in streaming e il
 * pulsante di stop della chat funziona come sempre. Modello / sforzo / canale
 * passano come override della scheda, senza toccare i default globali.
 * Usato dal server MCP del desktop (desktop-requests.ts).
 */

export interface McpChatRunDef {
  engine: string;
  prompt: string;
  workspacePath: string;
  model?: string | null;
  effort?: string | null;
  providerId?: string | null;
  sessionId?: string | null;
}

export interface McpChatRunHandle {
  runId: string;
  sessionId: string | null;
}

const resuming = new Set<string>();

function normalizeSessionId(value: string | null | undefined): string | null {
  const sessionId = value == null ? null : value.trim();
  if (sessionId === "") throw new Error("invalid_args: sessionId must be non-empty or null");
  return sessionId;
}

export async function startMcpChatRun(
  ownerId: string,
  def: McpChatRunDef,
): Promise<McpChatRunHandle> {
  const engine = def.engine?.trim();
  const prompt = def.prompt?.trim();
  const workspacePath = def.workspacePath?.trim();
  if (!engine) throw new Error(`invalid_args: ${ownerId} sessions.startRun: empty engine`);
  if (!prompt) throw new Error(`invalid_args: ${ownerId} sessions.startRun: empty prompt`);
  if (!workspacePath) {
    throw new Error(`invalid_args: ${ownerId} sessions.startRun: empty workspacePath`);
  }
  const sessionId = normalizeSessionId(def.sessionId);

  // Dynamic import: the chat store has a heavy dependency chain.
  const chat = await import("@thock/chat/features/chat/store");
  const store = chat.useChatStore.getState();
  const resumeKey = sessionId ? `${engine}/${sessionId}` : null;
  if (sessionId) {
    const known = store.sessions.some((session) =>
      session.engine === engine && session.sessionId === sessionId && session.workspacePath === workspacePath,
    );
    if (!known) throw new Error("session_not_found: engine, session and workspace must match an existing session");
    if (store.streamingByKey[resumeKey!] || store.bySession[resumeKey!]?.loading || resuming.has(resumeKey!)) {
      throw new Error("session_busy: the session is already running or loading");
    }
    resuming.add(resumeKey!);
  }
  let target: ActiveSession = {
    engine,
    sessionId,
    workspacePath,
    ...(sessionId ? {} : {
      ...(def.model ? { model: def.model } : {}),
      ...(def.effort ? { effort: def.effort as never } : {}),
      ...(def.providerId ? { provider: def.providerId } : {}),
    }),
  };
  let handle: McpChatRunHandle | null = null;
  try {
    if (sessionId) {
      dismissCenterSurfaces();
      await store.selectSession(engine, sessionId, workspacePath);
      const current = chat.useChatStore.getState();
      if (current.streamingByKey[resumeKey!] || current.bySession[resumeKey!]?.loading) {
        throw new Error("session_busy: the session is already running or loading");
      }
      const loaded = current.bySession[resumeKey!];
      if (loaded?.error && !loaded.messages.length) throw new Error("session_load_failed: unable to restore session history");
      // A model switched mid-session is only recorded on the tab; resuming must keep it, matching what the composer shows.
      target = current.openTabs.find((tab) =>
        tab.engine === engine && tab.sessionId === sessionId && tab.workspacePath === workspacePath,
      ) ?? target;
    }
    // send goes through the host chat send path: the session enters the sidebar, streams into bySession and can be stopped.
    await store.send(prompt, [], {
      onStarted: (info) => {
        handle = { ...info, sessionId: info.sessionId ?? sessionId };
      },
    }, target);
  } finally {
    if (resumeKey) resuming.delete(resumeKey);
  }
  if (!handle) {
    // Unreachable in theory: when send returns successfully, onStarted has already run.
    throw new Error(`${ownerId}: host did not report the run identity`);
  }
  return handle;
}
