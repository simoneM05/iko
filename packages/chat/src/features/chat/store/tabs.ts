import { ipc, type Message } from "@thock/ipc";
import { filterEngineOptions } from "../components/engine-options";
import { writeStored } from "@thock/ipc/storage";
import { readUiPrefs } from "@thock/ui/kit/ui-prefs";
import { moveChatGrants } from "../handoff/chat-grants";
import { migrateSingleUse } from "../single-use";
import { carryLook, dropLook } from "@thock/workbench/looking";
import {
  ENGINE_PREF_KEY,
  UNBOUND_DRAFT_KEY,
  persistTabs,
  sameTab,
  sessionKey,
  type ActiveSession,
} from "./persistence";
import {
  EMPTY_SESSION,
  moveSessionFlag,
  resolveSessionEffort,
  resolveLaunchModel,
  resolveSessionProvider,
  settledRuns,
} from "./stream";
import { effectivePermission } from "./permissions";
import { getSelectedBot } from "@thock/agents/features/bots/selected-bot";
import { botById } from "@thock/agents/features/bots/bot-store";
import { engineSupportsMemory } from "@thock/agents/features/bots/memory";
import { isEmptyAttachments, moveComposerState, resolveAttachmentKey } from "./attachments";
import { movePendingPlanReviews } from "./plan-review";
import type { ChatStore } from "./types";
import type { StoreGet, StoreSet } from "./context";

/**
 * Tab-strip actions: new/close/focus/move and the engine picker's pending-tab
 * retarget, plus the private helpers behind them (activateTab, removeTab, the
 * closed-tab reopen cache) which the other action groups reach through deps.
 */

export interface TabDeps {
  set: StoreSet;
  get: StoreGet;
  /** Hook for leaving a session (closing its tab / switching away): the background review uses it for a final pass
   *  (features/bots/memory-review.ts). */
  sessionEnded?: (engine: string, sessionId: string, workspacePath: string) => void;
}

/** Private tab helpers other action groups use (lifecycle closes tabs on
 * archive/delete, workspaces drop the reopen cache of a removed root). */
export interface TabHelpers {
  /** Revisit closed tabs after asynchronous history reads and turn settlement. */
  onClosedTabChange: (state: ChatStore, prev: ChatStore) => void;
  /** Activate a tab: existing sessions lazy-load via selectSession, pending chats just set. */
  activateTab: (tab: ActiveSession | null) => void;
  /** Stamp a per-tab composer override (model/effort) onto the active tab. */
  stampActiveTab: (patch: Partial<ActiveSession>) => void;
  /** Remove a tab; when it was active, fall back to its nearest neighbor. */
  removeTab: (
    engine: string,
    sessionId: string | null,
    workspacePath: string,
  ) => void;
  /** Drop a key from the closed-tab reopen cache (session deleted/archived). */
  forgetClosedTab: (key: string) => void;
  /** Drop reopen-cache entries for a removed workspace's dead keys. */
  forgetClosedTabs: (keys: Set<string>) => void;
}

export function createTabActions(
  deps: TabDeps,
): TabHelpers &
  Pick<
    ChatStore,
    "startNewChat" | "closeTab" | "replaceTab" | "focusTab" | "moveTab" | "setActiveEngine"
  > {
  const { set, get } = deps;

  /** Warm the shared OMP ACP daemon (and pre-load an existing session via
   * `session/resume` when sessionId is present) so the next send skips cold
   * startup. Safe on pending tabs, existing tabs, and engine switches. */
  function prewarmOmpSession(tab: ActiveSession) {
    if (tab.engine !== "omp") return;
    const key = sessionKey(tab.engine, tab.sessionId, tab.workspacePath);
    const session = get().bySession[key];
    if (get().streamingByKey[key] || session?.loading) return;
    const selectedBot = getSelectedBot(tab.workspacePath, tab.sessionId);
    const pinnedBot = selectedBot ? botById(selectedBot.id) : null;
    const memoryBot =
      pinnedBot &&
      pinnedBot.memory.enabled !== false &&
      engineSupportsMemory(get().engines, "omp")
        ? pinnedBot.id
        : null;
    void ipc
      .prewarmOmpSession?.({
        workspacePath: tab.workspacePath,
        sessionId: tab.sessionId,
        model: resolveLaunchModel(tab, session, get().models.omp) ?? null,
        effort: resolveSessionEffort(tab, session, get().efforts.omp) ?? null,
        permission: effectivePermission(get().engines, "omp", get().permission),
        providerId:
          resolveSessionProvider(tab, session, get().providers.omp) ?? null,
        memoryBot,
      })
      ?.catch(() => {});
  }

  /** Activate a tab: existing sessions lazy-load via selectSession, pending chats just set. */
  function activateTab(tab: ActiveSession | null) {
    // Switching away from an established session = the session ends: if the background review has unprocessed turns, it runs once more.
    // Activating a neighbor after closing a tab also goes through here; the memory module's own turn count prevents double triggers.
    const previous = get().active;
    if (
      previous?.sessionId &&
      (!tab || !sameTab(previous, tab.engine, tab.sessionId, tab.workspacePath))
    ) {
      deps.sessionEnded?.(previous.engine, previous.sessionId, previous.workspacePath);
    }
    if (!tab) {
      set({ active: null });
      persistTabs(get().openTabs, null);
      return;
    }
    if (tab.sessionId) {
      prewarmOmpSession(tab);
      void get().selectSession(tab.engine, tab.sessionId, tab.workspacePath);
    }
    else {
      // A pending tab sends with its own engine, so the picker must follow it
      // — otherwise the chip shows one CLI while sends go to another.
      const { activeEngine, openTabs } = get();
      if (tab.engine !== activeEngine) writeStored(ENGINE_PREF_KEY, tab.engine);
      // A still-running first turn can be reopened from the sidebar after
      // its tab was closed. Restore the tab together with its selection.
      const tabs = openTabs.some((candidate) => sameTab(candidate, tab.engine, null, tab.workspacePath))
        ? openTabs
        : [...openTabs, tab];
      set({ active: tab, activeEngine: tab.engine, openTabs: tabs });
      persistTabs(tabs, tab);
      prewarmOmpSession(tab);
    }
  }

  /** Stamp a per-tab composer override (model/effort) onto the active tab, so
   * the picker follows each session across tab switches. Persists with the
   * tab list; no-op without an active tab. */
  function stampActiveTab(patch: Partial<ActiveSession>) {
    set((s) => {
      const current = s.active;
      if (!current) return {};
      const active: ActiveSession = { ...current, ...patch };
      const openTabs = s.openTabs.map((t) =>
        sameTab(t, current.engine, current.sessionId, current.workspacePath)
          ? active
          : t,
      );
      persistTabs(openTabs, active);
      return { openTabs, active };
    });
  }

  /** Reopen cache for closed tabs: keys whose bySession entry survives tab
   * close so selectSession skips a backend reload, most-recently-closed
   * last. Bounded both by entry count AND retained payload/message size so a
   * few huge tool-heavy sessions cannot pin hundreds of MB in renderer RAM. */
  const CLOSED_CACHE_LIMIT = 4;
  const CLOSED_CACHE_MAX_CHARS = 8_000_000;
  const closedTabCache: string[] = [];

  // Immutable message arrays often survive several closes. A cached length
  // must not itself keep the history (or the session) alive.
  const sizesByRows = new WeakMap<Message[], number>();
  function historyChars(rows: Message[]): number {
    const known = sizesByRows.get(rows);
    if (known !== undefined) return known;
    let chars = 0;
    for (const m of rows) {
      chars += m.text.length + (m.planReview?.content.length ?? 0) + 128;
      for (const value of [m.args, m.result]) {
        if (value != null) chars += typeof value === "string" ? value.length : JSON.stringify(value).length;
      }
      if (m.images) {
        for (const img of m.images) chars += img.length;
      }
      if (chars > CLOSED_CACHE_MAX_CHARS) break;
    }
    sizesByRows.set(rows, chars);
    return chars;
  }

  function running(state: ChatStore, key: string) {
    return state.streamingByKey[key] || state.bySession[key]?.streaming;
  }

  function tabKey(tab: ActiveSession) {
    return sessionKey(tab.engine, tab.sessionId, tab.workspacePath);
  }

  /** The process kept for the next message has no tab to get one from. */
  function endIdleProcess(engine: string, sessionId: string | null) {
    if (!sessionId) return;
    if (engine === "codebuddy" || engine === "claude") void ipc.closeIdleProcess(sessionId).catch(() => {});
    if (engine === "omp") void ipc.closeOmpSession?.(sessionId)?.catch(() => {});
  }

  function rememberClosedTab(key: string) {
    // Two workspace tabs may share one native session.
    if (!get().bySession[key] || get().openTabs.some(t => tabKey(t) === key)) return;
    const i = closedTabCache.indexOf(key);
    if (i >= 0) closedTabCache.splice(i, 1);
    closedTabCache.push(key);
    trimClosedTabs();
  }

  function trimClosedTabs() {
    const state = get();
    const sizes = new Map<string, number>();
    let totalChars = 0;
    for (const cached of closedTabCache) {
      const session = state.bySession[cached];
      const size = historyChars(session.messages) + historyChars(session.subagentHistory);
      sizes.set(cached, size);
      totalChars += size;
    }
    let overflow = closedTabCache.length - CLOSED_CACHE_LIMIT;
    if (overflow <= 0 && totalChars <= CLOSED_CACHE_MAX_CHARS) return;
    const evict: string[] = [];
    for (const cached of closedTabCache) {
      if (overflow <= 0 && totalChars <= CLOSED_CACHE_MAX_CHARS) break;
      // A streaming closed tab still receives events — never evict it.
      if (running(state, cached)) continue;
      evict.push(cached);
      overflow--;
      totalChars -= sizes.get(cached) ?? 0;
    }
    if (evict.length === 0) return;
    for (const cached of evict) {
      closedTabCache.splice(closedTabCache.indexOf(cached), 1);
    }
    set((s) => {
      const bySession = { ...s.bySession };
      for (const cached of evict) {
        const current = bySession[cached];
        for (const id of current.settledRunIds ?? []) {
          const terminal = settledRuns.get(id);
          if (terminal?.kind === "done") terminal.evictedKey = cached;
        }
        const cards = current.messages.filter((m) =>
          m.question?.status === "pending" || (m.grant?.status === "pending" && m.path),
        );
        if (cards.length || current.queue.length) {
          bySession[cached] = {
            ...EMPTY_SESSION, messages: cards, historyEvicted: true,
            settledRunIds: current.settledRunIds,
            queue: current.queue, interrupted: current.interrupted,
            requestedModel: current.requestedModel, reportedModel: current.reportedModel,
            activeModel: current.activeModel, activeEffort: current.activeEffort,
            activeProvider: current.activeProvider,
          };
        } else delete bySession[cached];
      }
      return { bySession };
    });
  }

  let trimScheduled = false;
  function onClosedTabChange(state: ChatStore, prev: ChatStore) {
    const moved = state.composerAttachmentMoves !== prev.composerAttachmentMoves;
    const tabsChanged = state.openTabs !== prev.openTabs;
    const runsChanged = state.streamingByKey !== prev.streamingByKey;
    if (!moved && !tabsChanged && !runsChanged && state.bySession === prev.bySession) return;
    const open = tabsChanged || moved || runsChanged ? new Set(state.openTabs.map(tabKey)) : null;
    // Also covers external archive and workspace removal, which can filter
    // the tab list without going through removeTab.
    if (tabsChanged) {
      for (const tab of prev.openTabs) {
        const key = tabKey(tab);
        if (!open?.has(key)) state.cancelSubagentStatusRefresh?.(key);
      }
    }
    // An observed or explicitly resumed turn can outlive its cache entry.
    if (runsChanged) {
      for (const key of Object.keys(state.streamingByKey)) {
        if (!prev.streamingByKey[key] && state.bySession[key]?.historyEvicted &&
            !open?.has(key) && !closedTabCache.includes(key)) closedTabCache.push(key);
      }
    }
    for (let i = closedTabCache.length - 1; i >= 0; i--) {
      const from = closedTabCache[i];
      // Both the session event and the send response log key migrations,
      // even without attachments. Follow a first send closed before its id arrived.
      // A refresh may retire uploads before the history itself is removed.
      const key = moved
        ? resolveAttachmentKey(state.composerAttachmentMoves, from, prev.composerAttachmentMoves?.seq ?? 0) ?? from
        : from;
      const current = state.bySession[key];
      if (!current || open?.has(key) || (moved && closedTabCache.lastIndexOf(key) > i)) {
        closedTabCache.splice(i, 1);
        continue;
      }
      closedTabCache[i] = key;
      if (trimScheduled || running(state, key)) continue;
      const before = prev.bySession[from];
      if (from === key && !running(prev, from) && before?.messages === current.messages &&
          before.subagentHistory === current.subagentHistory) continue;
      // Let a whole event batch settle (done → turn_resumed, queue draining,
      // synchronous reopen). No history walk on each live delta.
      trimScheduled = true;
      queueMicrotask(() => {
        trimScheduled = false;
        trimClosedTabs();
      });
    }
  }

  /** Remove a tab; when it was active, fall back to its nearest neighbor. */
  function removeTab(
    engine: string,
    sessionId: string | null,
    workspacePath: string,
  ) {
    const s = get();
    const idx = s.openTabs.findIndex((t) =>
      sameTab(t, engine, sessionId, workspacePath),
    );
    if (idx < 0) return;
    const openTabs = s.openTabs.filter((_, i) => i !== idx);
    set({ openTabs });
    rememberClosedTab(sessionKey(engine, sessionId, workspacePath));
    if (!sessionId) dropLook(sessionKey(engine, null, workspacePath));
    if (s.active && sameTab(s.active, engine, sessionId, workspacePath)) {
      // activateTab fires one sessionEnded for this closed session.
      activateTab(openTabs[Math.min(idx, openTabs.length - 1)] ?? null);
    } else {
      if (sessionId) deps.sessionEnded?.(engine, sessionId, workspacePath);
      persistTabs(openTabs, s.active);
    }
  }

  /** Drop a key from the closed-tab reopen cache (session deleted/archived). */
  function forgetClosedTab(key: string) {
    forgetClosedTabs(new Set([key]));
  }

  /** Drop reopen-cache entries for a removed workspace's dead keys. */
  function forgetClosedTabs(keys: Set<string>) {
    for (const terminal of settledRuns.values()) {
      if (terminal.evictedKey && keys.has(terminal.evictedKey)) delete terminal.evictedKey;
    }
    for (let i = closedTabCache.length - 1; i >= 0; i--) {
      if (keys.has(closedTabCache[i])) closedTabCache.splice(i, 1);
    }
  }

  return {
    activateTab,
    stampActiveTab,
    removeTab,
    onClosedTabChange,
    forgetClosedTab,
    forgetClosedTabs,

    startNewChat: (workspacePath, engineOverride, onOpened) => {
      const state = get();
      const source = state.active;
      // Opening a chat syncs the picker to it, so a different picker engine on
      // an established chat means the user chose to continue it elsewhere.
      const pickedForSource =
        !engineOverride &&
        source !== null &&
        source.sessionId !== null &&
        source.workspacePath === workspacePath &&
        source.engine !== state.activeEngine;
      const workspace = state.workspaces.find((w) => w.path === workspacePath);
      const preferred = pickedForSource
        ? undefined
        : workspace && state.workspaceDefaultEngines[workspace.id];
      if (
        !engineOverride && preferred &&
        !filterEngineOptions(state.engines, (key) => key).some((option) => option.id === preferred)
      ) {
        // A repeat request while the dialog is up (⌘N) keeps the first one's cleanup.
        if (state.unavailableNewChat?.workspacePath !== workspacePath) {
          set({ unavailableNewChat: { workspacePath, engine: preferred, onOpened } });
        }
        return;
      }
      // Settings › General: every new chat starts with the same engine, unless
      // the project has its own or the user just picked another one.
      const favourite = pickedForSource ? "" : readUiPrefs().newChatEngine;
      const usable = favourite && filterEngineOptions(state.engines, (key) => key).some((option) => option.id === favourite);
      const engine = engineOverride ?? (preferred || (usable ? favourite : state.activeEngine));
      if (engine !== state.activeEngine) writeStored(ENGINE_PREF_KEY, engine);
      // Before activation: callers clear center surfaces and the /new draft here.
      onOpened?.();
      // One pending chat per workspace+engine: re-focus it instead of
      // piling up empty "new" tabs.
      const previous = get().active;
      set((s) => {
        const existing = s.openTabs.find(
          (t) =>
            t.sessionId === null &&
            t.engine === engine &&
            t.workspacePath === workspacePath,
        );
        const tab: ActiveSession = existing ?? {
          engine,
          sessionId: null,
          workspacePath,
        };
        const openTabs = existing ? s.openTabs : [...s.openTabs, tab];
        const newKey = sessionKey(tab.engine, tab.sessionId, tab.workspacePath);
        persistTabs(openTabs, tab);
        // Images pasted while there were no tabs (composerAttachments[""]) are handed to this session too.
        // Images can be merged and deduped without loss, so they always move (unlike drafts, which yield to existing text).
        // While the no-tab composer is showing (!s.active), record the migration even if an image is still saving,
        // so the image being saved follows to this session when it lands; with tabs open and an empty key,
        // skip it, so every ⌘N doesn't record a useless entry.
        const attachments =
          !s.active || !isEmptyAttachments(s.composerAttachments[UNBOUND_DRAFT_KEY])
            ? moveComposerState(s, UNBOUND_DRAFT_KEY, newKey)
            : {};
        // Text typed while there were no tabs (drafts[""]) belongs to this next session of the user:
        // move it over and delete the empty key, only once - otherwise it would leak into another workspace
        // created later. Other key changes already migrate drafts (engine-events'
        // pending→real id, setActiveEngine's engine switch); nobody handled the empty key before.
        // Don't swap the drafts reference when there is no draft to move (an empty string counts as nothing) or the target key already has its own draft:
        // startNewChat is also used to "focus an existing pending tab", and a needless new reference would make
        // every subscriber of the drafts object re-render for nothing.
        const unbound = s.drafts[UNBOUND_DRAFT_KEY];
        if (!unbound || s.drafts[newKey] !== undefined) {
          return { openTabs, active: tab, activeEngine: engine, unavailableNewChat: null, ...attachments };
        }
        const drafts = { ...s.drafts, [newKey]: unbound };
        delete drafts[UNBOUND_DRAFT_KEY];
        return { openTabs, active: tab, activeEngine: engine, unavailableNewChat: null, drafts, ...attachments };
      });
      // New-chat entry points (sidebar, ⌘N, workspace plus) skip activateTab,
      // so prewarm here. Re-focusing the same pending tab is not a switch.
      const tab = get().active;
      if (
        tab &&
        (!previous ||
          !sameTab(previous, tab.engine, tab.sessionId, tab.workspacePath))
      ) {
        prewarmOmpSession(tab);
      }
    },

    closeTab: (engine, sessionId, workspacePath) => {
      endIdleProcess(engine, sessionId);
      removeTab(engine, sessionId, workspacePath);
    },
    replaceTab: (from, to) => {
      const { openTabs } = get();
      if (tabKey(from) === tabKey(to) || !openTabs.some((t) => tabKey(t) === tabKey(from))) return;
      endIdleProcess(from.engine, from.sessionId);
      const stored = openTabs.find((t) => tabKey(t) === tabKey(to));
      const tab = { ...stored, ...to };
      set({
        openTabs: openTabs.filter((t) => t !== stored).map((t) => (tabKey(t) === tabKey(from) ? tab : t)),
      });
      rememberClosedTab(tabKey(from));
      activateTab(tab);
    },
    focusTab: (engine, sessionId, workspacePath) => {
      // Reuse the stored tab so its per-tab model/effort overrides apply.
      const stored = get().openTabs.find((t) =>
        sameTab(t, engine, sessionId, workspacePath),
      );
      activateTab(stored ?? { engine, sessionId, workspacePath });
    },
    moveTab: (engine, sessionId, workspacePath, toIndex) => {
      const s = get();
      const from = s.openTabs.findIndex((t) =>
        sameTab(t, engine, sessionId, workspacePath),
      );
      if (from < 0) return;
      const openTabs = [...s.openTabs];
      const [tab] = openTabs.splice(from, 1);
      openTabs.splice(Math.max(0, Math.min(toIndex, openTabs.length)), 0, tab);
      set({ openTabs });
      persistTabs(openTabs, s.active);
    },

    setActiveEngine: (engine) => {
      writeStored(ENGINE_PREF_KEY, engine);
      // Only the retarget below actually changes what the active tab runs (a
      // tab with a real session keeps its own engine, and a first turn still
      // in flight is left alone).
      const before = get();
      const beforeActive = before.active;
      const retargets =
        !!beforeActive &&
        beforeActive.sessionId === null &&
        beforeActive.engine !== engine &&
        !before.bySession[
          sessionKey(beforeActive.engine, null, beforeActive.workspacePath)
        ]?.streaming;
      set((s) => {
        const active = s.active;
        // A pending (never-sent) tab has no backend session yet, so it
        // follows the picker: retarget it to the newly selected engine.
        // Otherwise the chip shows the new CLI while sends still go to the
        // engine the tab was created with.
        if (!active || active.sessionId !== null || active.engine === engine) {
          return { activeEngine: engine };
        }
        const oldKey = sessionKey(active.engine, null, active.workspacePath);
        // First turn still in flight (native id not yet assigned): event
        // routing is keyed to the old engine, so leave the tab untouched.
        if (s.bySession[oldKey]?.streaming) return { activeEngine: engine };
        const newKey = sessionKey(engine, null, active.workspacePath);
        const existing = s.openTabs.find(
          (t) =>
            !sameTab(
              t,
              active.engine,
              active.sessionId,
              active.workspacePath,
            ) &&
            t.sessionId === null &&
            t.engine === engine &&
            t.workspacePath === active.workspacePath,
        );
        // Carry unsent drafts / session state over to the new key.
        const bySession = { ...s.bySession };
        const drafts = { ...s.drafts };
        if (bySession[oldKey] && !bySession[newKey])
          bySession[newKey] = bySession[oldKey];
        delete bySession[oldKey];
        // The text the user is looking at belongs to the tab the picker is
        // retargeting, so it wins over an empty destination draft. A
        // destination that already holds typed text keeps it (the tab was
        // folded into, not replaced), but an empty string is not a draft.
        if (drafts[oldKey] !== undefined) {
          if (!drafts[newKey]) drafts[newKey] = drafts[oldKey];
          delete drafts[oldKey];
        }
        // Un-sent attachments belong to the tab being retargeted, exactly like
        // its draft: the pending tab keeps its pictures across the switch.
        const attachments = moveComposerState(s, oldKey, newKey);
        let openTabs: ActiveSession[];
        let nextActive: ActiveSession;
        if (existing) {
          // A pending tab for this engine+workspace already exists: fold
          // into it instead of stacking a duplicate.
          openTabs = s.openTabs.filter(
            (t) =>
              !sameTab(
                t,
                active.engine,
                active.sessionId,
                active.workspacePath,
              ),
          );
          nextActive = existing;
        } else {
          // Engine retarget: the old engine's model/effort overrides don't
          // apply to the new one — drop them so defaults resolve fresh.
          nextActive = {
            ...active,
            engine,
            model: undefined,
            effort: undefined,
            provider: undefined,
          };
          openTabs = s.openTabs.map((t) =>
            sameTab(t, active.engine, active.sessionId, active.workspacePath)
              ? nextActive
              : t,
          );
        }
        persistTabs(openTabs, nextActive);
        return {
          activeEngine: engine,
          openTabs,
          active: nextActive,
          bySession,
          drafts,
          ...attachments,
          pendingPlanReviewsByKey: movePendingPlanReviews(s.pendingPlanReviewsByKey, oldKey, newKey),
          streamingByKey: moveSessionFlag(s.streamingByKey, oldKey, newKey),
          retryingByKey: moveSessionFlag(s.retryingByKey, oldKey, newKey),
        };
      });
      if (retargets && beforeActive) {
        const oldKey = sessionKey(beforeActive.engine, null, beforeActive.workspacePath);
        const newKey = sessionKey(engine, null, beforeActive.workspacePath);
        migrateSingleUse(oldKey, newKey);
        moveChatGrants(oldKey, newKey);
        carryLook(oldKey, newKey);
        const nextActive = get().active;
        if (nextActive) prewarmOmpSession(nextActive);
      }
    },
  };
}
