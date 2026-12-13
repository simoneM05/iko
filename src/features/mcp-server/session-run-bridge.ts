import { dismissCenterSurfaces } from "@/features/chat/center-surfaces";
import type { ActiveSession } from "@/features/chat/store";

/**
 * Avvia un turno di chat per conto del server MCP (desktop-requests.ts).
 *
 * Il turno passa dalla pipeline della chat dell'app: la sessione compare
 * subito nella barra laterale (in esecuzione), si apre in streaming e il
 * pulsante di stop della chat funziona come sempre. Modello / sforzo / canale
 * passano come override della scheda, senza toccare i default globali.
 * (Spostato qui da features/plugins/runtime quando è stato tolto il sistema
 * plugin; i nomi sono rimasti quelli originali.)
 */

export interface PluginChatRunDef {
  engine: string;
  prompt: string;
  workspacePath: string;
  model?: string | null;
  effort?: string | null;
  providerId?: string | null;
  sessionId?: string | null;
}

export interface PluginChatRunHandle {
  runId: string;
  sessionId: string | null;
}

const resuming = new Set<string>();

function normalizeSessionId(value: string | null | undefined): string | null {
  const sessionId = value == null ? null : value.trim();
  if (sessionId === "") throw new Error("invalid_args: sessionId must be non-empty or null");
  return sessionId;
}

export async function startPluginChatRun(
  pluginId: string,
  def: PluginChatRunDef,
): Promise<PluginChatRunHandle> {
  const engine = def.engine?.trim();
  const prompt = def.prompt?.trim();
  const workspacePath = def.workspacePath?.trim();
  if (!engine) throw new Error(`invalid_args: ${pluginId} sessions.startRun: empty engine`);
  if (!prompt) throw new Error(`invalid_args: ${pluginId} sessions.startRun: empty prompt`);
  if (!workspacePath) {
    throw new Error(`invalid_args: ${pluginId} sessions.startRun: empty workspacePath`);
  }
  const sessionId = normalizeSessionId(def.sessionId);

  // 动态引入：chat store 依赖链重。
  const chat = await import("@/features/chat/store");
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
  let handle: PluginChatRunHandle | null = null;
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
      // 会话内切换的模型只记在标签页上，续接须沿用它，与输入框显示一致。
      target = current.openTabs.find((tab) =>
        tab.engine === engine && tab.sessionId === sessionId && tab.workspacePath === workspacePath,
      ) ?? target;
    }
    // send 走宿主聊天发送路径：会话进侧栏、流式进 bySession、可停。
    await store.send(prompt, [], {
      onStarted: (info) => {
        handle = { ...info, sessionId: info.sessionId ?? sessionId };
      },
    }, target);
  } finally {
    if (resumeKey) resuming.delete(resumeKey);
  }
  if (!handle) {
    // 理论上不可达：send 成功返回时 onStarted 已经跑过。
    throw new Error(`${pluginId}: host did not report the run identity`);
  }
  return handle;
}
