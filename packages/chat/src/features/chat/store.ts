import { create } from "zustand";
import { ipc, type SessionMeta, type SessionPage } from "@thock/ipc";
import { botById } from "@thock/agents/features/bots/bot-store";
import { getSelectedBot } from "@thock/agents/features/bots/selected-bot";
import {
  noteSessionEnded,
  noteTurnCompleted,
  reviewSchedule,
  reviewTranscript,
  type ReviewContext,
} from "@thock/agents/features/bots/memory-review";
import {
  ENGINE_PREF_KEY,
  sessionKey,
} from "./store/persistence";
import { resolveLaunchModel } from "./store/stream";
import { readPermissionPref } from "./store/permissions";
import { createTabActions } from "./store/tabs";
import { createMessagingActions } from "./store/messaging";
import { createSessionActions } from "./store/sessions";
import { createWorkspaceActions } from "./store/workspaces";
import { createPreferenceActions } from "./store/preferences";
import { createComposerActions } from "./store/composer";
import { NO_ATTACHMENT_MOVES, NO_COMPOSER_ATTACHMENTS } from "./store/attachments";
import type { ChatStore } from "./store/types";
import { bindActionErrorReporter, bindWorkbenchSession } from "@thock/workbench/session";

// Facade re-exports: callers keep importing everything from "../store".
export { parseDraftSessionKey, sessionKey } from "./store/persistence";
export type { ActiveSession } from "./store/persistence";
export type {
  QueuedMessage,
  QueueMoveDirection,
  SessionState,
} from "./store/stream";
export type { ChatStore } from "./store/types";
export { effectivePermission } from "./store/permissions";
export { sortedWorkspaceGroups } from "./store/session-utils";

/** Unlisteners for the module-scope event subscriptions set up in init. */
const eventTeardowns: Array<() => void> = [];

/** Load a page of session history, routing remote (plugin-fed, e.g. WSL
 *  distro CLI) transcripts through the host's remote fetch instead of the
 *  local db lookup. `meta` is looked up from the current session catalog
 *  when not supplied (usage refresh can't key by workspace). */
function loadHistoryPage(
  engine: string,
  sessionId: string,
  workspacePath: string,
  limit?: number,
  beforeSeq?: number | null,
  meta?: SessionMeta,
  forceReload?: boolean,
): Promise<SessionPage> {
  const m =
    meta ??
    useChatStore
      .getState()
      .sessions.find(
        (s) =>
          s.engine === engine &&
          s.sessionId === sessionId &&
          s.workspacePath === workspacePath,
      );
  if (m?.remote && m.remotePath) {
    if (forceReload) return ipc.loadRemoteSessionPage(workspacePath, engine, sessionId, m.remotePath, limit, beforeSeq, true);
    return ipc.loadRemoteSessionPage(workspacePath, engine, sessionId, m.remotePath, limit, beforeSeq);
  }
  if (forceReload) return ipc.loadSessionPage(engine, sessionId, limit, beforeSeq, true);
  return beforeSeq === undefined
    ? ipc.loadSessionPage(engine, sessionId, limit)
    : ipc.loadSessionPage(engine, sessionId, limit, beforeSeq);
}

export const useChatStore = create<ChatStore>((set, get, api) => {
  /** Review context for one turn / one session: returned only when the
   *  selected bot has review on. Review is a sub-feature of memory: it does not
   *  fire when memory or review is off, or when the bot was deleted. */
  function memoryReviewContext(key: string): ReviewContext | null {
    const s = get();
    const session = s.bySession[key];
    // A turn still streaming has not "ended": review once it settles or the
    // user really leaves the session, otherwise we tidy half a conversation
    // and pay for an extra call.
    if (!session || session.streaming) return null;
    const tab = s.openTabs.find(
      (t) => sessionKey(t.engine, t.sessionId, t.workspacePath) === key,
    );
    const meta = tab
      ? undefined
      : s.sessions.find(
          (m) => sessionKey(m.engine, m.sessionId, m.workspacePath) === key,
        );
    const engine = tab?.engine ?? meta?.engine;
    const sessionId = tab?.sessionId ?? meta?.sessionId;
    const workspacePath = tab?.workspacePath ?? meta?.workspacePath;
    if (!engine || !sessionId || !workspacePath) return null;
    const selected = getSelectedBot(workspacePath, sessionId);
    const bot = selected ? botById(selected.id) : null;
    const schedule = reviewSchedule(bot);
    if (!bot || !schedule) return null;
    const transcript = reviewTranscript(session.messages);
    // A turn with only tool rows and no prose has nothing to tidy.
    if (!transcript.trim()) return null;
    return {
      key,
      botId: bot.id,
      engine,
      providerId: session.activeProvider ?? s.providers[engine] ?? null,
      // A background review is a send like any other: launch from the request
      // side, never from the name the engine reported running (#1554).
      model: resolveLaunchModel(tab ?? { engine }, session, s.models[engine]) ?? null,
      everyNTurns: schedule.everyNTurns,
      transcript,
    };
  }

  const turnSettled = (key: string) => {
    const context = memoryReviewContext(key);
    if (context) noteTurnCompleted(context);
  };
  const sessionEnded = (
    engine: string,
    sessionId: string,
    workspacePath: string,
  ) => {
    const context = memoryReviewContext(
      sessionKey(engine, sessionId, workspacePath),
    );
    if (context) noteSessionEnded(context);
  };

  const {
    activateTab,
    stampActiveTab,
    removeTab,
    forgetClosedTab,
    forgetClosedTabs,
    onClosedTabChange,
    ...tabActions
  } = createTabActions({ set, get, sessionEnded });
  eventTeardowns.push(api.subscribe(onClosedTabChange));
  const { drainQueue, markUnseenIfBackground, ...messagingActions } =
    createMessagingActions({
      set,
      get,
      loadHistoryPage,
      subscribe: (listener) => useChatStore.subscribe(listener),
    });
  const sessionActions = createSessionActions({
    set,
    get,
    loadHistoryPage,
    eventTeardowns,
    activateTab,
    removeTab,
    forgetClosedTab,
    drainQueue,
    markUnseenIfBackground,
    turnSettled,
  });
  const workspaceActions = createWorkspaceActions({
    set,
    get,
    activateTab,
    forgetClosedTabs,
  });
  const preferenceActions = createPreferenceActions({
    set,
    get,
    stampActiveTab,
  });
  const composerActions = createComposerActions({ set });

  return {
    workspaces: [],
    sessions: [],
    archivedSessionKeys: {},
    engines: [],
    active: null,
    openTabs: [],
    activeEngine: localStorage.getItem(ENGINE_PREF_KEY) ?? "claude",
    permission: readPermissionPref(),
    efforts: {},
    ompServiceTier: null,
    codexServiceTier: null,
    models: {},
    providers: {},
    threadLimit: 10,
    workspaceGroups: [],
    workspaceAliases: {},
    workspaceDefaultEngines: {},
    unavailableNewChat: null,
    dismissUnavailableNewChat: () => set({ unavailableNewChat: null }),
    archivedWorkspaces: [],
    sendShortcut: "enter",
    thinkingAutoCollapse: true,
    wideLayout: false,
    bySession: {},
    pendingPlanReviewsByKey: {},
    streamingByKey: {},
    retryingByKey: {},
    forkingByKey: {},
    unseen: {},
    drafts: {},
    composerAttachments: NO_COMPOSER_ATTACHMENTS,
    composerAttachmentMoves: NO_ATTACHMENT_MOVES,
    pendingMention: null,
    actionError: null,
    initialized: false,

    ...sessionActions,
    ...workspaceActions,
    ...tabActions,
    ...preferenceActions,
    ...composerActions,
    ...messagingActions,
  };
});

// I domini sotto la chat (files, git, mcp…) leggono il contesto
// workspace/sessione da @thock/workbench, non da qui.
bindWorkbenchSession(useChatStore);
bindActionErrorReporter((message) => useChatStore.setState({ actionError: message }));

// Dev-only handle for poking the store from the webview console; stripped
// from production builds by the env guard.
if (import.meta.env.DEV) {
  (window as unknown as { __chatStore: typeof useChatStore }).__chatStore =
    useChatStore;
}

// HMR swaps this module for a fresh store; without dispose the old module's
// engine/session listeners keep firing into the dead store (and init on the
// new store would double-subscribe).
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    for (const teardown of eventTeardowns.splice(0)) teardown();
  });
}
