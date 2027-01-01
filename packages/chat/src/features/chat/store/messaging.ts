import { grantCited, hopOf, moveChatGrants, noteTurn } from "../handoff/chat-grants";
import type { Delivery } from "../handoff/message-chat";
import { migrateSingleUse } from "../single-use";
import { migrateSideQuestions } from "../side-question-threads";
import { forgetRefusals } from "@thock/workbench/features/agent-requests";
import { carryLook } from "@thock/workbench/looking";
import { ipc, type Message } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { newId } from "@thock/ipc/id";
import i18n from "@thock/i18n";
import {
  dedupeTabs,
  persistTabs,
  sessionKey,
  type ActiveSession,
} from "./persistence";
import {
  EMPTY_SESSION,
  applyStreamParts,
  drainPending,
  moveSessionFlag,
  patchSession,
  resolveLaunchModel,
  resolveSessionEffort,
  resolveSessionProvider,
  routeRun,
  rememberSettledRun,
  runRouting,
  settledRuns,
  type QueuedMessage,
  setSessionFlag,
  abandonCompaction,
  settleLiveRows,
  untrackRun,
} from "./stream";
import { mergeUsage, parseUsage } from "../usage";
import { moveComposerState } from "./attachments";
import { compactCommand, isCompactCommandRow } from "../internal-rows";
import { compactRefusal, compactRequest, type CompactRefusal } from "../compaction";
import { useArtifacts } from "../artifact-panel/store";
import { getContextOff } from "../context-off";
import { compactAtOf } from "../auto-compact-context";
import { nextQueueCheck, nextToSend } from "./scheduled-queue";
import { hasFreeSlot, nextInLine, type WaitingChat } from "./turn-gate";
import { overSpendCap } from "./spend-cap";
import { limitBackAt, useUsageLimitsStore } from "../usage-limits";
import { readUiPrefs } from "@thock/ui/kit/ui-prefs";
import {
  bindRunLifecycle,
  handleEngineEvents,
  interruptingRunTerminals,
  type ChatEngineEvent,
  dropRunUsage,
  firstLineTitle,
  optimisticMeta,
  patchGrantBySeq,
  registerPendingRunLifecycle,
  unregisterRunLifecycle,
  replayBufferedEngineEvents,
  rememberModelForRun,
  rememberEffortForRun,
  patchQuestionByRequestId,
  reapOrphanedRuns,
  rememberProviderForRun,
  upsertSessionMetaInto,
} from "./engine-events";
import { planRevisionStatus } from "./turn-notice";
import { ASK_OTHER_OPTION, askLoops, beginAskSubmit, revertAskSubmit } from "./ask-loop";
import type { SendOptions } from "./types";
import { canSteer } from "../steer";
import { movePendingPlanReviews, patchPlanReview, planReviewsIn, updatePendingPlanReviews } from "./plan-review";
import { effectivePermission } from "./permissions";
import {
  buildBotBlock,
  hasAgentBlock,
} from "@thock/agents/features/bots/agent-block";
import {
  clearSelectedBot,
  freezeSelectedBotBlock,
  getSelectedBot,
  migrateSelectedBot,
} from "@thock/agents/features/bots/selected-bot";
import { buildBotPromptBlock } from "@thock/agents/features/bots/bot-block";
import { engineSupportsMemory } from "@thock/agents/features/bots/memory";
import { botById } from "@thock/agents/features/bots/bot-store";
import { assembleBotPrompt, builtInBotShell } from "@thock/agents/features/bots/bot-prompt";
import { appendCommittedRows } from "./session-utils";
import { isWatchedElsewhere } from "./watched";
import type { ChatStore } from "./types";
import type {
  LoadHistoryPage,
  StoreGet,
  StoreSet,
  StoreSubscribe,
} from "./context";

/**
 * Messaging: sending prompts (optimistic turn, native-id adoption, queue
 * drain), the message queue, interrupt, grant/question replies, compaction,
 * and the post-turn usage refresh. drainQueue and markUnseenIfBackground are
 * returned alongside the actions — init wires them into engine-event handling.
 */

export interface MessagingDeps {
  set: StoreSet;
  get: StoreGet;
  loadHistoryPage: LoadHistoryPage;
  subscribe: StoreSubscribe;
}

/** Less than the window has to answer an agent (`app_link.rs`). */
const DELIVERY_WAIT_MS = 12_000;

/** Session key: use the target the caller gave, otherwise fall back to the active session.
 *  When split, every pane has its own composer and queue, so the global active can't be used blindly. */
function keyOfTarget(
  target: ActiveSession | null | undefined,
  active: ActiveSession | null,
): string {
  const session = target ?? active;
  return session
    ? sessionKey(session.engine, session.sessionId, session.workspacePath)
    : "";
}

/** Call sites that already computed the key pass it; without one, fall back to the active session. */
function resolveKey(key: string | undefined, active: ActiveSession | null): string {
  return key ?? keyOfTarget(null, active);
}

/** The one answer value a question card sends. A multi-select pick arrives as
 * labels and travels as the text the CLI's free-form editor would have given. */
function answerText(answers: Record<string, string | string[]>): string {
  const value = Object.values(answers)[0];
  return Array.isArray(value) ? value.join(", ") : value ?? "";
}

export function createMessagingActions(
  deps: MessagingDeps,
): Pick<
  ChatStore,
  | "send"
  | "respondToGrant"
  | "respondToPlanReview"
  | "resumePlanReview"
  | "respondToQuestion"
  | "resendLastUser"
  | "queueMessage"
  | "sendFromChat"
  | "resumeQueue"
  | "removeQueued"
  | "moveQueued"
  | "editQueued"
  | "rewriteQueued"
  | "clearQueue"
  | "sendQueuedNow"
  | "steerQueued"
  | "interrupt"
  | "compactContext"
  | "refreshSessionUsage"
> & {
  /** After a turn ends, send the oldest queued message for that session. */
  drainQueue: (key: string) => void;
  /** After a turn failed on the plan limit: start again when it resets. */
  resumeAfterLimit: (key: string, engine: string) => boolean;
  /** Store listener: a turn ended somewhere, whoever waits for a place goes. */
  onTurnsChange: () => void;
  /** Preference listener: the number of agents or the spending cap changed. */
  onLimitsChange: () => void;
  /** Flag a finished background session for the sidebar's unseen dot. */
  markUnseenIfBackground: (key: string) => void;
} {
  const { set, get, loadHistoryPage, subscribe } = deps;
  // A replacement turn can reset the session's shared interrupted flag.
  // Keep cancellation attached to the send waiting on hooks or its ACK.
  const pendingSends = new Map<string, { cancelled: boolean; runId: string }>();
  /** Chats whose send has begun but does not stream yet (a bot's prompt is
   *  still being read): they already hold their place. */
  const launching = new Set<string>();
  /** Messages of another agent that waits to hear where they got, by id. */
  const deliveries = new Map<string, (delivery: Delivery) => void>();
  const settleDelivery = (id: string, delivery: Delivery) => deliveries.get(id)?.(delivery);

  /** The chat a queued message leaves from: its tab. A message of another
   *  agent does not need one: its chat may never have been opened. */
  function tabFor(key: string, item: QueuedMessage | undefined): ActiveSession | undefined {
    const { openTabs, sessions, archivedSessionKeys } = get();
    const tab = openTabs.find((t) => sessionKey(t.engine, t.sessionId, t.workspacePath) === key);
    if (tab || item?.hop === undefined || archivedSessionKeys[key]) return tab;
    const meta = sessions.find((s) => sessionKey(s.engine, s.sessionId, s.workspacePath) === key);
    return meta && { engine: meta.engine, sessionId: meta.sessionId, workspacePath: meta.workspacePath };
  }

  /**
   * Send a prompt to a specific tab. Unlike the public `send` action this is
   * not bound to the active session, so the queue can drain on a background
   * tab after its turn finishes there.
   */
  async function sendPrompt(
    tab: ActiveSession,
    prompt: string,
    images: string[],
    options?: SendOptions,
  ) {
    if (!prompt.trim() && images.length === 0) return;
    // A pinned bot's assembled prompt rides along as a tail block the
    // transcript keeps (the bubble strips it back out for display). Slash
    // prompts ("/compact") never get it, and a re-sent committed message
    // already carries its block, so re-injecting would duplicate it.
    //
    // The block is frozen on first send: the rest of this session reuses that
    // exact text, so editing the bot mid-conversation cannot change a prompt
    // the model has already been primed with (and the prefix cache holds).
    const selectedBot = getSelectedBot(tab.workspacePath, tab.sessionId);
    // Memory tools must be re-mounted on every send (every send is a new process); only the
    // prompt is frozen. Mount conditions: a custom Bot is selected, its memory is on, and this engine supports MCP.
    const pinnedBot = selectedBot ? botById(selectedBot.id) : null;
    const memoryToolAvailable =
      pinnedBot !== null &&
      pinnedBot.memory.enabled !== false &&
      engineSupportsMemory(get().engines, tab.engine);
    // Built-in resolve failures are re-flagged after the optimistic-turn
    // patch below (which resets `error` for the new turn).
    let agentResolveError: string | null = null;
    if (selectedBot && !prompt.startsWith("/") && !hasAgentBlock(prompt)) {
      if (selectedBot.block) {
        prompt += `\n\n${selectedBot.block}`;
      } else if (selectedBot.source === "builtIn") {
        // Built-in picks store no prompt: resolve the current catalog prompt
        // at send time. A since-disabled catalog entry fails the resolve —
        // drop the stale pin, surface the session error banner, and still
        // send the bare text.
        try {
          const resolved = await ipc.resolveEnabledBuiltInAgent(selectedBot.id);
          const block = buildBotBlock({
            name: resolved.name,
            icon: resolved.icon ?? undefined,
            body: assembleBotPrompt({
              bot: builtInBotShell(resolved.name, resolved.prompt),
            }).text,
          });
          freezeSelectedBotBlock(tab.workspacePath, tab.sessionId, block);
          prompt += `\n\n${block}`;
        } catch {
          clearSelectedBot(tab.workspacePath, tab.sessionId);
          agentResolveError = i18n.t("chat.agentUnavailable");
        }
      } else {
        const bot = botById(selectedBot.id);
        if (bot) {
          const block = await buildBotPromptBlock(bot, { memoryToolAvailable });
          freezeSelectedBotBlock(tab.workspacePath, tab.sessionId, block);
          prompt += `\n\n${block}`;
        } else {
          // The bot was deleted between picking and sending. Say so instead
          // of silently sending a bare prompt the user did not ask for.
          clearSelectedBot(tab.workspacePath, tab.sessionId);
          agentResolveError = i18n.t("chat.botUnavailable");
        }
      }
    }
    const engine = tab.engine;
    const key = sessionKey(engine, tab.sessionId, tab.workspacePath);
    if (options?.onStarted && tab.sessionId && (get().streamingByKey[key] || get().bySession[key]?.loading)) {
      throw new Error("session_busy: the session is already running or loading");
    }
    // Resolve BEFORE the optimistic rows land: the patch below writes
    // requestedModel, and a resolver reading it afterwards would see its own
    // write instead of the session's own record.
    // The session's own model, not the engine default: continuing a
    // conversation keeps running the model that conversation uses. Only the
    // request side is read here — what the engine reported running is response
    // evidence and must never become the next `--model` (#1554).
    const model =
      resolveLaunchModel(tab, get().bySession[key], get().models[engine]) ||
      null;
    // Remember what this session runs, spelled as the picker spells it: the
    // engine's own transcript keeps only the bare model name, so this record
    // is what a restart or another client reads back (see
    // ipc.rememberSessionModel). A brand-new session has no id yet — its
    // `session` event carries the model instead.
    if (model) {
      if (tab.sessionId) {
        void ipc
          .rememberSessionModel(engine, tab.sessionId, model)
          .catch(() => {});
      } else {
        rememberModelForRun(key, model);
      }
    }
    const effort =
      resolveSessionEffort(tab, get().bySession[key], get().efforts[engine]) ??
      null;
    // Remember the level the way the model is remembered: the picker follows
    // the session, so a reopened session — here, in another window, or on the
    // phone — keeps running the level it ran instead of the engine default.
    if (effort) {
      if (tab.sessionId) {
        void ipc
          .rememberSessionEffort?.(engine, tab.sessionId, effort)
          ?.catch(() => {});
      } else {
        rememberEffortForRun(key, effort);
      }
    }
    const provider =
      resolveSessionProvider(
        tab,
        get().bySession[key],
        get().providers[engine],
      ) ?? null;
    if (provider) {
      if (tab.sessionId) {
        void ipc
          .rememberSessionProvider?.(engine, tab.sessionId, provider)
          ?.catch(() => {});
      } else {
        rememberProviderForRun(key, provider);
      }
    }
    // Optimistic user message.
    const hookRunId = newId();
    const previousSend = pendingSends.get(key);
    if (previousSend) previousSend.cancelled = true;
    const pendingSend = { cancelled: false, runId: hookRunId };
    pendingSends.set(key, pendingSend);
    // Optimistic user message, right away: the turn must be visible (and
    // stoppable) while the send is in flight.
    set((s) => ({
      streamingByKey: setSessionFlag(s.streamingByKey, key, true),
    }));
    launching.delete(key);
    if (!isCompactCommandRow({ role: "user", text: prompt })) useArtifacts.getState().ask(key);
    appendCommittedRows(
      set,
      key,
      [
        {
          role: "user",
          text: prompt,
          ts: new Date().toISOString(),
          images: images.length ? [...images] : undefined,
        },
      ],
      {
        streaming: true,
        error: null,
        interrupted: false,
        turnStartedAt: Date.now(),
        activeModel: model,
        // The launch record: this is what the next send starts from.
        requestedModel: model,
        activeEffort: effort,
        activeProvider: provider,
        // The tail indicator counts this reply, not the one before it.
        turnUsage: null,
        // The check belongs to this run: the launch event reopens it.
        responseCheck: null,
      },
    );
    // The sidebar lists by last message: this one counts from now, not from
    // the rescan after the reply. A new chat enters the list with its id.
    if (tab.sessionId) {
      const sentAt = Date.now();
      set((s) => ({
        sessions: s.sessions.map((row) =>
          row.engine === engine && row.sessionId === tab.sessionId ? { ...row, updatedAt: sentAt } : row,
        ),
      }));
    }
    // Register the run lifecycle BEFORE the send: a fast engine's
    // session/delta/done events may outrun the send result, and unregistered
    // events would have no run to land on.
    registerPendingRunLifecycle(hookRunId, {
      engine,
      sessionId: tab.sessionId,
      workspacePath: tab.workspacePath,
    });
    // Refresh independently: a slow history read must not delay sending or Stop.
    void get().refreshSessionUsage(key);
    // Stop and early events must address the same lifecycle registered above.
    const requestedRunId = hookRunId;
    void reapOrphanedRuns(set, routeRun(requestedRunId, key));
    if (agentResolveError) {
      patchSession(set, key, { error: agentResolveError });
    }
    try {
      const result = await ipc.sendMessage({
        runId: requestedRunId,
        engine,
        workspacePath: tab.workspacePath,
        sessionId: tab.sessionId,
        prompt,
        promptContributions: [],
        nativeCompact: options?.nativeCompact === true,
        imagePaths: images.length ? images : null,
        model,
        effort,
        permission: effectivePermission(
          get().engines,
          engine,
          get().permission,
        ),
        providerId: provider,
        memoryBot: memoryToolAvailable ? pinnedBot.id : null,
        contextOff: engine === "claude" ? { ...getContextOff(key), ...compactAtOf(key) } : null,
      });
      options?.onOutcome?.(null);
      // Rekey the pre-registered lifecycle to the real run id (a no-op when an
      // early event already bound it) and adopt the native session id.
      bindRunLifecycle(hookRunId, result.runId, result.sessionId ?? tab.sessionId);
      // Older backends choose their own id. Retire the provisional route.
      if (result.runId !== requestedRunId) {
        runRouting.delete(requestedRunId);
        untrackRun(requestedRunId);
      }
      // Host capabilities (MCP session turns) use this hook to get the turn identity after a successful spawn;
      // chat sends don't pass it, behavior unchanged.
      pendingSend.runId = result.runId;
      options?.onStarted?.({ runId: result.runId, sessionId: result.sessionId ?? null });
      // A whole turn can finish while invoke is still pending. Its session
      // event has then moved the state and done has removed the routing entry.
      const terminal = settledRuns.get(result.runId);
      const knownKey = runRouting.get(result.runId) ?? terminal?.evictedKey ?? Object.keys(get().bySession).find(
        (candidate) => get().bySession[candidate]?.settledRunIds?.includes(result.runId),
      );
      const settled = !!terminal || (knownKey && get().bySession[knownKey]?.settledRunIds?.includes(result.runId));
      // A closed first turn can settle and be evicted before invoke returns.
      // Its pending key is reusable. Retarget the old follow-up route, but
      // never move a replacement tab, its draft or its running turn.
      const evictedPending = terminal?.evictedKey === key && !tab.sessionId;
      if (evictedPending && result.sessionId) {
        terminal.evictedKey = sessionKey(engine, result.sessionId, tab.workspacePath);
      }
      if (terminal && pendingSends.get(key) !== pendingSend) return;
      if (evictedPending && get().openTabs.some(t =>
        sessionKey(t.engine, t.sessionId, t.workspacePath) === key,
      ) && !get().bySession[key]?.settledRunIds?.includes(result.runId)) return;
      // A turn that settled while invoke was pending still needs the adoption
      // when its session announcement never arrived (an older backend, or a
      // done that carried the id silently): without it the tab stays pending
      // forever and no one clears its streaming flag. If onSession already
      // migrated the state, bySession[key] is gone and this stays a no-op.
      const stillPending = evictedPending || (get().bySession[key] !== undefined && (!knownKey || knownKey === key));
      if (result.sessionId && !tab.sessionId
          && (!settled || (knownKey && get().bySession[knownKey]?.interrupted) || stillPending)) {
        // Preassigned native id (grok): adopt immediately.
        migrateSelectedBot(tab.workspacePath, result.sessionId);
        const newKey = sessionKey(
          engine,
          result.sessionId,
          tab.workspacePath,
        );
        migrateSingleUse(key, newKey);
        migrateSideQuestions(key, newKey);
        moveChatGrants(key, newKey);
        carryLook(key, newKey);
        if (model) {
          void ipc
            .rememberSessionModel?.(engine, result.sessionId, model)
            ?.catch(() => {});
        }
        if (effort) {
          void ipc
            .rememberSessionEffort?.(engine, result.sessionId, effort)
            ?.catch(() => {});
        }
        if (provider) {
          void ipc
            .rememberSessionProvider?.(engine, result.sessionId, provider)
            ?.catch(() => {});
        }
        if (!settled) void reapOrphanedRuns(set, routeRun(result.runId, newKey));
        set((s) => {
          const bySession = { ...s.bySession };
          if (bySession[key]) {
            bySession[newKey] = bySession[key];
            if (newKey !== key) delete bySession[key];
          }
          // Stamp only the tab that owns this run; blanketing every pending
          // tab of this engine+workspace would create duplicate session tabs.
          let stamped = false;
          const openTabs = dedupeTabs(
            s.openTabs.map((t) => {
              if (
                stamped ||
                t.engine !== engine ||
                t.sessionId !== null ||
                t.workspacePath !== tab.workspacePath
              ) {
                return t;
              }
              stamped = true;
              return { ...t, sessionId: result.sessionId, effort: undefined };
            }),
          );
          // Only the active tab adopts the native id on `active`; a
          // background drain leaves the user's current tab untouched.
          const active =
            s.active &&
            s.active.engine === engine &&
            s.active.sessionId === null &&
            s.active.workspacePath === tab.workspacePath
              ? { ...s.active, sessionId: result.sessionId, effort: undefined }
              : s.active;
          // The draft typed while the CLI was starting follows the tab to the
          // native key: the composer reads the native key afterwards, so a
          // draft left under `new:` would read back as "" and wipe the field.
          const drafts = { ...s.drafts };
          if (newKey !== key && drafts[key] !== undefined) {
            if (drafts[newKey] === undefined) drafts[newKey] = drafts[key];
            delete drafts[key];
          }
          // Un-sent attachments ride along too (see the draft note above):
          // a picture attached before the CLI assigned the session id is
          // still waiting in the composer of THIS conversation — or still
          // being saved, which the recorded move redirects. Only when this
          // set is the migration: if the session event beat this response,
          // onSession already moved them, and recording the move again would
          // pull a picture pasted since into the next new chat (same key)
          // over to this session.
          const attachments =
            evictedPending || s.bySession[key] !== undefined ? moveComposerState(s, key, newKey) : {};
          return {
            bySession,
            openTabs,
            active,
            drafts,
            ...attachments,
            pendingPlanReviewsByKey: movePendingPlanReviews(s.pendingPlanReviewsByKey, key, newKey),
            streamingByKey: moveSessionFlag(s.streamingByKey, key, newKey),
            retryingByKey: moveSessionFlag(s.retryingByKey, key, newKey),
          };
        });
        persistTabs(get().openTabs, get().active);
        // Sidebar row + tab title pick the new session up immediately
        // instead of waiting for the post-turn rescan.
        upsertSessionMetaInto(
          set,
          optimisticMeta(
            engine,
            result.sessionId,
            tab.workspacePath,
            firstLineTitle(prompt),
          ),
        );
      } else if (!runRouting.has(result.runId) && !settled && get().bySession[key]) {
        // The engine can announce its session id while the invoke is in
        // flight; onSession rekeys the run to the native key then, and
        // routing it back to the pre-send key would strand the live turn
        // there while the tab renders the native key. If the pending state
        // is already gone the turn migrated (and possibly settled): routing
        // the id back would resurrect a dead pending key on the next event.
        void reapOrphanedRuns(set, routeRun(result.runId, key));
      }
      replayBufferedEngineEvents(result.runId, {
        set,
        get,
        drainQueue,
        resumeAfterLimit,
        markUnseenIfBackground,
        upsertSessionMeta: (meta) => upsertSessionMetaInto(set, meta),
        refreshSessionUsage: (sessionKey) => get().refreshSessionUsage(sessionKey),
      });
      // Stop can precede native spawn while invoke is still in flight; retry
      // the interrupt now that the backend has registered the child.
      // Session adoption may have moved the state, so read the live key.
      const liveKey = runRouting.get(result.runId) ?? knownKey ?? (
        result.sessionId && !tab.sessionId
          ? sessionKey(engine, result.sessionId, tab.workspacePath)
          : key);
      if (pendingSend.cancelled || get().bySession[liveKey]?.interrupted) {
        unregisterRunLifecycle(result.runId);
        patchSession(set, liveKey, { settledRunIds: rememberSettledRun(get().bySession[liveKey], result.runId) });
        runRouting.delete(result.runId);
        untrackRun(result.runId);
        dropRunUsage(result.runId);
        // A replacement may already own the same native session. Only the
        // immutable run id belongs to this late acknowledgement.
        await ipc.interruptSession(result.runId).catch(() => false);
      }
    } catch (error) {
      unregisterRunLifecycle(hookRunId);
      // An authoritative terminal event already completed this turn. Its
      // late transport error must not fail another turn using the same key.
      if (settledRuns.has(requestedRunId)) {
        options?.onOutcome?.(null);
        return;
      }
      options?.onOutcome?.(errorText(error));
      const failedKey = runRouting.get(requestedRunId) ?? key;
      runRouting.delete(requestedRunId);
      untrackRun(requestedRunId);
      dropRunUsage(requestedRunId);
      set((s) => ({
        streamingByKey: setSessionFlag(s.streamingByKey, failedKey, false),
      }));
      patchSession(set, failedKey, {
        ...abandonCompaction(get().bySession[failedKey] ?? EMPTY_SESSION, "failed"),
        error: String(error),
        streaming: false,
        turnStartedAt: null,
      });
      // The send never became a turn, so no engine event will report one:
      // without this the rest of the queue waits for a settle that is not
      // coming. Each drain consumes one item, so a run of failures empties
      // the queue instead of looping.
      void get().refreshSessionUsage(failedKey);
      if (!get().bySession[failedKey]?.interrupted) drainQueue(failedKey);
    } finally {
      if (pendingSends.get(key) === pendingSend) pendingSends.delete(key);
    }
  }

  /** Flag a finished background session as unseen so the sidebar shows the
   * green dot until the user opens it; the watched active tab never flags. */
  function markUnseenIfBackground(key: string) {
    const active = get().active;
    const activeKey = active
      ? sessionKey(active.engine, active.sessionId, active.workspacePath)
      : null;
    if (key === activeKey || isWatchedElsewhere(key)) return;
    set((s) => (s.unseen[key] ? {} : { unseen: { ...s.unseen, [key]: true } }));
  }

  /** After a turn ends, send the oldest queued message for that session. */
  function drainQueue(key: string) {
    const s = get();
    const session = s.bySession[key];
    // Its turn is on its way: the end of that one drains again.
    if (!session || session.streaming || launching.has(key) || session.queue.length === 0) return;
    const head = nextToSend(session.queue, Date.now());
    const tab = tabFor(key, head);
    if (!head || !tab) return;
    // Another agent does not answer a plan in the user's place.
    if (head.hop !== undefined && s.pendingPlanReviewsByKey[key]?.length) return;
    const cap = readUiPrefs().chatSpendCap;
    if (cap > 0 && tab.sessionId) {
      void overSpendCap(tab.engine, tab.sessionId, cap).then((over) => {
        if (over) holdForSpend(key, head.id, cap);
        else sendInTurn(key, head);
      });
      return;
    }
    sendInTurn(key, head);
  }

  /** The turn is over: what it did not read waits like the rest again. */
  function dropSteering(key: string) {
    if (!get().bySession[key]?.queue.some((item) => item.steerId)) return;
    patchQueue(key, (queue) => queue.map((item) => (item.steerId ? { ...item, steerId: undefined } : item)));
  }

  /** Look at a queue whose chat may have gone quiet without a turn end to say
   *  so. A stop keeps it parked: going on is the user's call. */
  function drainIfIdle(key: string) {
    if (!get().bySession[key]?.interrupted) drainQueue(key);
  }

  /** The user goes on after a stop: the queue leaves again, in its order. */
  function resumeQueue(key: string) {
    if (get().bySession[key]?.interrupted) patchSession(set, key, { interrupted: false });
    drainQueue(key);
  }

  const patchQueue = (key: string, change: (queue: QueuedMessage[]) => QueuedMessage[]) =>
    set((s) => {
      const prev = s.bySession[key] ?? EMPTY_SESSION;
      const queue = change(prev.queue);
      return queue === prev.queue ? {} : { bySession: { ...s.bySession, [key]: { ...prev, queue } } };
    });

  const keyOfQueued = (id: string) =>
    Object.entries(get().bySession).find(([, session]) => session.queue.some((item) => item.id === id))?.[0];

  const enqueue = (key: string, item: Omit<QueuedMessage, "id" | "queuedAt">): string => {
    const id = newId();
    patchQueue(key, (queue) => [...queue, { ...item, id, queuedAt: Date.now() }]);
    return id;
  };

  const refusalOf = (tab: ActiveSession, item: QueuedMessage) => {
    const asked = compactRequest(item.text, item.images, tab.workspacePath);
    return asked && compactRefusal(get().engines, tab, asked.keep, { attached: asked.attached });
  };

  /** The row stays, with the reason: what was typed is not lost. */
  function refuseQueued(key: string, id: string, refused: CompactRefusal) {
    patchQueue(key, (queue) => queue.map((entry) =>
      (entry.id === id ? { ...entry, refused, waits: undefined, sendAt: undefined } : entry)));
    patchSession(set, key, { error: i18n.t(refused) });
  }

  /** Send one queued message now, whoever else is working. False when it is
   *  gone, its chat is busy or its tab closed. */
  function sendQueued(key: string, id: string): boolean {
    const s = get();
    const session = s.bySession[key];
    const item = session?.queue.find((entry) => entry.id === id);
    const tab = tabFor(key, item);
    if (!session || session.streaming || !item || item.editing !== undefined || !tab) return false;
    const refusal = refusalOf(tab, item);
    if (refusal) {
      refuseQueued(key, id, refusal);
      // Those behind do not wait for it.
      queueMicrotask(() => drainIfIdle(key));
      return true;
    }
    patchQueue(key, (queue) => queue.filter((entry) => entry !== item));
    void start(tab, item.text, item.images, {
      hop: item.hop,
      auto: item.auto,
      onOutcome: (error) => settleDelivery(id, error === null ? { state: "delivered" } : { state: "failed", error }),
    });
    return true;
  }

  /** Ask the engine to sum the chat up; false when it cannot, and the chat
   *  says why. */
  async function sendCompaction(tab: ActiveSession, trigger: "manual" | "threshold", keep?: string, attached = false): Promise<boolean> {
    const key = sessionKey(tab.engine, tab.sessionId, tab.workspacePath);
    const refusal = compactRefusal(get().engines, tab, keep, { attached });
    if (refusal) {
      patchSession(set, key, { error: i18n.t(refusal) });
      return false;
    }
    // The tail status strip swaps its label for the whole run. `automatic`
    // stays false: this is a /compact turn we own, so the settle path of
    // compactContext (and the done/end handlers) clear it. The engine's own
    // mid-turn compaction events are the only producer of automatic: true, and
    // they must not take ownership of this flag. `trigger` records who asked.
    patchSession(set, key, { compaction: { automatic: false, startedAt: Date.now(), trigger } });
    try {
      await sendPrompt(tab, compactCommand(keep), [], { nativeCompact: true });
    } catch (error) {
      patchSession(set, key, { compaction: null });
      throw error;
    }
    return true;
  }

  /** The user sent it: its agent may write to the chats cited in it. */
  function grantCitedIn(prompt: string, key: string, { engine, sessionId, workspacePath }: ActiveSession) {
    grantCited(prompt, key, { engine, sessionId: sessionId ?? "", workspacePath }, (chat) =>
      get().bySession[sessionKey(chat.engine, chat.sessionId, chat.workspacePath)]?.interrupted === true);
  }

  /** `sendPrompt`, holding a place from the first instant. */
  async function start(
    tab: ActiveSession,
    prompt: string,
    images: string[],
    options?: { hop?: number; auto?: boolean; onOutcome?: SendOptions["onOutcome"] },
  ) {
    const key = sessionKey(tab.engine, tab.sessionId, tab.workspacePath);
    launching.add(key);
    noteTurn(key, options?.hop ?? 0, options?.auto);
    if (options?.hop === undefined && !options?.auto) {
      grantCitedIn(prompt, key, tab);
      forgetRefusals(tab.workspacePath);
    }
    try {
      const asked = compactRequest(prompt, images, tab.workspacePath);
      if (asked) await sendCompaction(tab, "manual", asked.keep, asked.attached);
      else await sendPrompt(tab, prompt, images, { onOutcome: options?.onOutcome });
    } finally {
      if (launching.delete(key)) {
        // It never became a turn: nothing else will look at the queue.
        drainIfIdle(key);
        startWaiting();
      }
    }
  }

  const runningCount = () => new Set([...Object.keys(get().streamingByKey), ...launching]).size;

  function* waitingChats(): Generator<WaitingChat> {
    const { openTabs, bySession } = get();
    for (const tab of openTabs) {
      const key = sessionKey(tab.engine, tab.sessionId, tab.workspacePath);
      const session = bySession[key];
      if (session && !session.streaming && !launching.has(key)) yield { key, queue: session.queue };
    }
    const open = new Set(openTabs.map((tab) => sessionKey(tab.engine, tab.sessionId, tab.workspacePath)));
    for (const [key, { queue, streaming, interrupted }] of Object.entries(bySession)) {
      if (queue.length === 0 || streaming || interrupted || open.has(key) || launching.has(key)) continue;
      if (tabFor(key, nextToSend(queue, Date.now()))) yield { key, queue };
    }
  }

  /** No free place, or someone was here first. */
  const mustWait = () => {
    const max = readUiPrefs().maxRunning;
    return max > 0 && (!hasFreeSlot(runningCount(), max) || nextInLine(waitingChats(), Date.now()) !== null);
  };

  function sendInTurn(key: string, item: QueuedMessage) {
    if (!mustWait()) {
      sendQueued(key, item.id);
      return;
    }
    patchQueue(key, (queue) => queue.map((entry) => (entry.id === item.id ? { ...entry, waits: "slot" } : entry)));
    startWaiting();
    if (get().bySession[key]?.queue.some((entry) => entry.id === item.id)) settleDelivery(item.id, { state: "queued", why: "slot" });
  }

  /** Let the waiting messages go, the oldest first, while there is room. */
  function startWaiting() {
    while (hasFreeSlot(runningCount(), readUiPrefs().maxRunning)) {
      const next = nextInLine(waitingChats(), Date.now());
      if (!next || !sendQueued(next.key, next.item.id)) return;
    }
  }

  function holdForSpend(key: string, id: string, cap: number) {
    patchQueue(key, (queue) => queue.map((entry) => (entry.id === id ? { ...entry, waits: "spend" } : entry)));
    patchSession(set, key, { error: i18n.t("chat.spendCapReached", { amount: `$${cap}` }) });
    settleDelivery(id, { state: "queued", why: "spend" });
  }

  /** A message typed by the user, or a resend: it leaves at once when the
   *  spending cap and the number of agents at work allow it, else it waits in
   *  the chat's queue. Turns the app itself drives (compaction, MCP) are
   *  awaited by their caller and always leave. */
  async function launch(tab: ActiveSession, prompt: string, images: string[], options?: SendOptions) {
    if (options?.onStarted || options?.nativeCompact || (!prompt.trim() && images.length === 0)) {
      return sendPrompt(tab, prompt, images, options);
    }
    const key = sessionKey(tab.engine, tab.sessionId, tab.workspacePath);
    const cap = readUiPrefs().chatSpendCap;
    if (cap > 0 && tab.sessionId) {
      const over = await overSpendCap(tab.engine, tab.sessionId, cap);
      if (over) {
        holdForSpend(key, enqueue(key, { text: prompt, images }), cap);
        return;
      }
      // A second message sent during the read above: one turn at a time.
      if (get().streamingByKey[key]) {
        enqueue(key, { text: prompt, images });
        return;
      }
    }
    if (!get().streamingByKey[key] && mustWait()) {
      enqueue(key, { text: prompt, images, waits: "slot" });
      startWaiting();
      return;
    }
    await start(tab, prompt, images);
  }

  /** The chat as the next send reads it, when it was never opened: what it
   *  ran on. Its past is read when the user opens it. */
  function knowChat(key: string, { engine, sessionId }: ActiveSession) {
    if (get().bySession[key]) return;
    const meta = get().sessions.find((s) => s.engine === engine && s.sessionId === sessionId);
    patchSession(set, key, {
      historyEvicted: true,
      ...(meta?.model ? { activeModel: meta.model, requestedModel: meta.model } : {}),
      ...(meta?.effort ? { activeEffort: meta.effort } : {}),
      ...(meta?.provider ? { activeProvider: meta.provider } : {}),
    });
  }

  /** A message of another agent, or of Kitsubi (`auto`). It never stops a turn, nor goes past a stop,
   *  a plan or a limit of the user: it waits in the queue and says why. */
  async function sendFromChat(target: ActiveSession, text: string, hop: number, overStop: boolean, auto?: boolean): Promise<Delivery> {
    const key = sessionKey(target.engine, target.sessionId, target.workspacePath);
    knowChat(key, target);
    const id = enqueue(key, { text, images: [], hop, auto });
    const chat = get().bySession[key];
    if (chat.streaming || get().streamingByKey[key] || launching.has(key)) return { state: "queued", why: "working" };
    if (get().pendingPlanReviewsByKey[key]?.length) return { state: "queued", why: "plan" };
    const first = nextToSend(chat.queue, Date.now())?.id === id;
    if (chat.interrupted) {
      // What the user parked with the stop is not to leave with it.
      if (!overStop || chat.queue.length > 1) return { state: "queued", why: "stopped" };
      patchSession(set, key, { interrupted: false });
    }
    if (!first) {
      drainQueue(key);
      return { state: "queued", why: "behind" };
    }
    const { promise, resolve } = Promise.withResolvers<Delivery>();
    const timer = setTimeout(() => {
      // Out of the queue its turn is starting: how that ends is not known yet.
      const waits = get().bySession[key]?.queue.some((item) => item.id === id);
      resolve(waits ? { state: "queued", why: "slow" } : { state: "starting" });
    }, DELIVERY_WAIT_MS);
    deliveries.set(id, resolve);
    drainQueue(key);
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      deliveries.delete(id);
    }
  }

  let seenTurns: ChatStore["streamingByKey"] = {};
  let seenTabs: ChatStore["openTabs"] = [];
  let seenPlans: ChatStore["pendingPlanReviewsByKey"] = {};
  /** What waited behind a plan the user put aside: no turn ends to let it go.
   *  A plan with an answer starts its own turn, whose end does. */
  function onPlansChange() {
    const { pendingPlanReviewsByKey: plans, bySession } = get();
    if (plans === seenPlans) return;
    const before = seenPlans;
    seenPlans = plans;
    for (const [key, was] of Object.entries(before)) {
      if (plans[key]?.length || !bySession[key]?.queue.length) continue;
      const answered = was.some(({ planId, revision }) => {
        const status = planRevisionStatus(bySession[key].messages, planId, revision);
        return status === "approved" || status === "changes_requested";
      });
      if (!answered) queueMicrotask(() => drainIfIdle(key));
    }
  }

  function readIfSeen(key: string) {
    const { active, openTabs, bySession, readMissedPast } = get();
    if (!bySession[key]?.historyEvicted) return;
    const tab = openTabs.find((t) => sessionKey(t.engine, t.sessionId, t.workspacePath) === key);
    if (!tab?.sessionId) return;
    const front = active && sessionKey(active.engine, active.sessionId, active.workspacePath) === key;
    if (front || isWatchedElsewhere(key)) void readMissedPast(tab.engine, tab.sessionId, tab.workspacePath);
  }

  function onTurnsChange() {
    onPlansChange();
    const { streamingByKey: turns, openTabs: tabs } = get();
    if (tabs !== seenTabs) {
      const before = new Set(seenTabs.map((t) => sessionKey(t.engine, t.sessionId, t.workspacePath)));
      seenTabs = tabs;
      // A turn that ended while its tab was closed left the queue there.
      for (const tab of tabs) {
        const key = sessionKey(tab.engine, tab.sessionId, tab.workspacePath);
        if (!before.has(key) && get().bySession[key]?.queue.length) queueMicrotask(() => drainIfIdle(key));
      }
    }
    if (turns === seenTurns) return;
    // Ended in whatever way: a CLI that died sends no last event.
    const ended = Object.keys(seenTurns).filter((key) => !turns[key]);
    seenTurns = turns;
    for (const key of ended) {
      dropSteering(key);
      queueMicrotask(() => drainIfIdle(key));
      queueMicrotask(() => readIfSeen(key));
    }
    // After the settle that is running now: a chat's own queue is looked at
    // first, and takes its place in the line.
    queueMicrotask(startWaiting);
  }

  let seenCap = readUiPrefs().chatSpendCap;
  function onLimitsChange() {
    const cap = readUiPrefs().chatSpendCap;
    if (cap !== seenCap) {
      seenCap = cap;
      for (const [key, session] of Object.entries(get().bySession)) {
        if (!session.queue.some((item) => item.waits === "spend")) continue;
        patchQueue(key, (queue) => queue.map((item) => (item.waits === "spend" ? { ...item, waits: undefined } : item)));
        patchSession(set, key, { error: null });
        drainQueue(key);
      }
    }
    startWaiting();
  }

  function resumeAfterLimit(key: string, engine: string): boolean {
    if (!readUiPrefs().resumeAtLimit) return false;
    const session = get().bySession[key];
    const model = session?.activeModel ?? get().models[engine] ?? "";
    const backAt = limitBackAt(useUsageLimitsStore.getState().byEngine[engine], model, Date.now());
    if (!session || backAt === null) return false;
    patchQueue(key, (queue) => [
      { id: newId(), text: i18n.t("chat.resumePrompt"), images: [], queuedAt: Date.now(), sendAt: backAt, hop: hopOf(key) || undefined, auto: true },
      // One that was refused leaves by hand only: it has no moment to wait for.
      ...queue.map((item) => (item.refused ? item : { ...item, sendAt: Math.max(item.sendAt ?? 0, backAt) })),
    ]);
    watchScheduled();
    return true;
  }

  let queueTimer: ReturnType<typeof setTimeout> | undefined;
  /** One timer for every message that waits for its moment; none waiting, no
   *  timer. */
  function watchScheduled() {
    clearTimeout(queueTimer);
    const wait = nextQueueCheck(Object.values(get().bySession).map((s) => s.queue), Date.now());
    queueTimer = wait === null ? undefined : setTimeout(() => {
      const now = Date.now();
      for (const [key, session] of Object.entries(get().bySession)) {
        if (session.queue.some((item) => item.sendAt !== undefined && item.sendAt <= now)) drainQueue(key);
      }
      watchScheduled();
    }, wait);
  }

  function cancelPendingQuestions(messages: Message[], runId?: string): Message[] {
    return messages.map((message) => {
      const question = message.question;
      if (question?.status !== "pending" || (runId && question.runId !== runId)) return message;
      return {
        ...message,
        question: {
          ...question,
          status: "cancelled",
          ...(question.permission ? { permission: { toolName: question.permission.toolName } } : {}),
        },
      };
    });
  }

  function settleInterruptedSession(key: string) {
    // Settle locally FIRST: the killed run's done event can arrive while
    // the kill IPCs below are still in flight, and onDone drains the queue
    // whenever interrupted is still false — that would fire the next
    // queued message right after the user pressed stop.
    const pending = drainPending(key);
    set((s) => {
      const stopped = s.bySession[key] ?? EMPTY_SESSION;
      const cur = stopped.compaction ? { ...stopped, ...abandonCompaction(stopped, "stopped") } : stopped;
      const messages = settleLiveRows(
        pending
          ? applyStreamParts(cur.messages, pending.parts, pending.model)
          : cur.messages,
      );
      return {
        bySession: {
          ...s.bySession,
          [key]: {
            ...cur,
            messages: cancelPendingQuestions(messages),
            streaming: false,
            interrupted: true,
            turnStartedAt: null,
            retry: null,
            // Stopped: what waited for a free place is parked like the rest.
            queue: cur.queue.some((item) => item.waits === "slot")
              ? cur.queue.map((item) => (item.waits === "slot" ? { ...item, waits: undefined } : item))
              : cur.queue,
          },
        },
        streamingByKey: setSessionFlag(s.streamingByKey, key, false),
        retryingByKey: setSessionFlag(s.retryingByKey, key, false),
      };
    });
  }

  function settleInterruptedRun(key: string, runId: string) {
    unregisterRunLifecycle(runId);
    patchSession(set, key, {
      settledRunIds: rememberSettledRun(get().bySession[key], runId),
    });
    runRouting.delete(runId);
    untrackRun(runId);
    dropRunUsage(runId);
  }

  async function interruptOwnedRun(runId: string) {
    if (!runRouting.has(runId)) return;
    if (interruptingRunTerminals.has(runId)) throw new Error("run_stop_pending");
    const terminals: ChatEngineEvent[] = [];
    interruptingRunTerminals.set(runId, terminals);
    try {
      let stopped: boolean;
      try {
        stopped = await ipc.interruptSession(runId);
      } catch (error) {
        if (!terminals.length) throw error;
        stopped = false;
      }
      if (!stopped && !terminals.length) throw new Error("run_stop_failed");
      const key = runRouting.get(runId);
      if (!key) return;
      const pending = pendingSends.get(key);
      const shared = (pending && pending.runId !== runId)
        || [...runRouting].some(([other, route]) => other !== runId && route === key);
      if (!shared) settleInterruptedSession(key);
      else {
        const messages = get().bySession[key]?.messages;
        if (messages) patchSession(set, key, { messages: cancelPendingQuestions(messages, runId) });
      }
      settleInterruptedRun(key, runId);
      if (!shared) void get().refreshSessionUsage(key);
    } finally {
      interruptingRunTerminals.delete(runId);
      if (terminals.length) {
        handleEngineEvents(terminals, {
          set,
          get,
          drainQueue,
          resumeAfterLimit,
          markUnseenIfBackground,
          upsertSessionMeta: (meta) => upsertSessionMetaInto(set, meta),
          refreshSessionUsage: (key) => get().refreshSessionUsage(key),
        });
      }
    }
  }

  /** Interrupt by session key: shared by the public `interrupt(target)` and the queue's "send now".
   *  A key rather than a session object, because queued items of background sessions only carry the key. */
  async function interruptByKey(key: string) {
    // An in-flight send not yet launched: mark it cancelled so its late
    // launch does not start a run the user already stopped.
    const pendingSend = pendingSends.get(key);
    if (pendingSend) {
      pendingSend.cancelled = true;
      pendingSends.delete(key);
    }
    // The stop scope is fixed before awaiting IPC; turns sent later are not part of this request.
    const deadRunIds: string[] = [];
    for (const [runId, routed] of runRouting) {
      if (routed === key) deadRunIds.push(runId);
    }
    settleInterruptedSession(key);
    // Registry is keyed by native session id once known; before that the
    // run id routes. Try both.
    const sessionId = key.includes("/") ? key.slice(key.indexOf("/") + 1) : "";
    if (sessionId && !key.startsWith("new:"))
      await ipc.interruptSession(sessionId).catch(() => false);
    // Independent kills, one IPC call per routed run — fired together.
    await Promise.all(
      deadRunIds.map((runId) => ipc.interruptSession(runId).catch(() => false)),
    );
    // The runs are dead: drop their routing and usage entries so the maps
    // cannot grow forever. (A late done event would also remove them.)
    for (const runId of deadRunIds) {
      settleInterruptedRun(key, runId);
    }
    // Refresh without holding Stop: the read can take three loads with
    // backoff, and Stop must complete immediately (every other caller
    // fires and forgets).
    void get().refreshSessionUsage(key);
  }

  return {
    drainQueue,
    resumeAfterLimit,
    onTurnsChange,
    onLimitsChange,
    markUnseenIfBackground,

    send: async (prompt, images, options, target) => {
      const session = target === undefined ? get().active : target;
      if (!session) return;
      const key = sessionKey(session.engine, session.sessionId, session.workspacePath);
      const waiting = get().bySession[key]?.queue ?? [];
      const open = get().openTabs.some((t) => sessionKey(t.engine, t.sessionId, t.workspacePath) === key);
      // What was written before leaves before.
      if (!options && open && (prompt.trim() || images.length > 0) && nextToSend(waiting, Date.now())) {
        enqueue(key, { text: prompt, images });
        resumeQueue(key);
        return;
      }
      await launch(session, prompt, images, options);
    },

    respondToGrant: async (key, seq, accept) => {
      const message = get().bySession[key]?.messages.find((m) => m.grant && (m.actionSeq ?? m.seq) === seq);
      if (!message || message.role !== "grant" || message.grant?.status !== "pending") {
        return;
      }
      if (!accept) {
        patchGrantBySeq(set, key, seq, () => ({ status: "declined" }));
        return;
      }
      const path = message.path;
      if (!path) return;
      try {
        await ipc.grantRoot(path);
        patchGrantBySeq(set, key, seq, (grant) => ({
          ...grant,
          status: "granted",
        }));
      } catch (error) {
        patchSession(set, key, { error: errorText(error) });
      }
    },

    respondToPlanReview: async (key, planId, expectedRevision, decision, feedback) => {
      const row = (get().bySession[key]?.messages ?? []).find(
        (m) =>
          m.planReview?.planId === planId &&
          m.planReview?.revision === expectedRevision,
      );
      const record = row?.planReview;
      // Only an open revision can be decided; anything else (already
      // submitted, settled, unknown) is a stale click the backend CAS would
      // reject anyway.
      if (
        !record ||
        (record.status !== "awaiting_review" && record.status !== "deferred")
      ) {
        return { kind: "error", error: i18n.t("chat.planReviewNotPending") };
      }
      const text = feedback?.trim() || undefined;
      if (decision === "request_changes" && !text) {
        return { kind: "error", error: i18n.t("chat.planReviewFeedbackRequired") };
      }
      if (decision !== "defer" && !record.complete) {
        return { kind: "error", error: i18n.t("chat.planReviewIncomplete") };
      }
      const revertTo = record.status;
      patchPlanReview(set, key, planId, expectedRevision, (cur) => ({
        ...cur,
        status: "submitting",
      }));
      try {
        const outcome = await ipc.respondPlanReview(
          planId,
          expectedRevision,
          decision,
          text,
        );
        // Applied or conflict, the returned record is the backend's truth:
        // a conflict replaces the card with the current state instead of
        // pretending the submit landed.
        patchPlanReview(set, key, planId, expectedRevision, () => outcome.review, true);
        return outcome.outcome === "applied"
          ? { kind: "applied", record: outcome.review }
          : { kind: "conflict", record: outcome.review };
      } catch (error) {
        // Never fake success: the card returns to its pre-submit status so
        // the user can retry (or the next settled event resolves it).
        patchPlanReview(set, key, planId, expectedRevision, (cur) =>
          cur.status === "submitting" ? { ...cur, status: revertTo } : cur,
        );
        return { kind: "error", error: errorText(error) };
      }
    },

    resumePlanReview: (key, resume) => {
      set((s) => {
        const cur = s.bySession[key];
        if (!cur || cur.planReviewResume === resume) return {};
        return {
          bySession: { ...s.bySession, [key]: { ...cur, planReviewResume: resume } },
          pendingPlanReviewsByKey: updatePendingPlanReviews(s.pendingPlanReviewsByKey, key, planReviewsIn(cur.messages), resume),
        };
      });
    },

    respondToQuestion: async (key, seq, answers) => {
      const message = get().bySession[key]?.messages.find((m) => m.question && (m.actionSeq ?? m.seq) === seq);
      const question = message?.question;
      if (
        !message ||
        message.role !== "question" ||
        !question ||
        question.status !== "pending"
      ) {
        return;
      }
      if (question.permission) {
        try {
          await ipc.answerQuestion(question.runId, question.requestId, answers);
        } catch (error) {
          const current = get().bySession[key]?.messages.find((m) => m.question && (m.actionSeq ?? m.seq) === seq)?.question;
          if (current?.status === "pending") patchSession(set, key, { error: errorText(error) });
        }
        return;
      }
      // A multi-select round is answered through the CLI's free-form row, whose
      // editor then carries the picked labels: replying to the select frame with
      // a label only toggles the CLI's own set and re-asks the same question.
      const loop = answers
        ? beginAskSubmit(key, seq, answerText(answers))
        : undefined;
      try {
        await ipc.answerQuestion(
          question.runId,
          question.requestId,
          loop ? { [loop.base]: ASK_OTHER_OPTION } : answers,
        );
        patchQuestionByRequestId(set, key, question.runId, question.requestId, (cur) => ({
          ...cur,
          status: answers ? ("answered" as const) : ("dismissed" as const),
          ...(answers ? { answers } : {}),
        }));
        // Skipping abandons the round: the CLI settles it as cancelled.
        if (!answers) askLoops.delete(key);
      } catch (error) {
        // The answer never reached the process (the run is gone): surface it;
        // a later question_settled event resolves the still-pending card.
        if (loop) revertAskSubmit(key, seq);
        patchSession(set, key, { error: errorText(error) });
      }
    },

    resendLastUser: async (key) => {
      const s = get();
      if (s.streamingByKey[key]) return; // a turn is already running
      const messages = s.bySession[key]?.messages ?? [];
      const lastUser = [...messages].reverse().find((m) => m.role === "user");
      if (!lastUser) return;
      const tab =
        s.openTabs.find(
          (t) => sessionKey(t.engine, t.sessionId, t.workspacePath) === key,
        ) ?? s.active;
      if (tab)
        await launch(tab, lastUser.text, lastUser.images ?? []);
    },

    queueMessage: (text, images, target, sendAt, how = readUiPrefs().whileRunning === "interrupt" ? "stop" : "queue") => {
      const session = target === undefined ? get().active : target;
      if (!session || (!text.trim() && images.length === 0)) return;
      const key = sessionKey(
        session.engine,
        session.sessionId,
        session.workspacePath,
      );
      const id = enqueue(key, { text, images, ...(sendAt === undefined ? {} : { sendAt }) });
      if (sendAt !== undefined) watchScheduled();
      // "Interrupt" instead of "wait its turn": stop the reply, read this now.
      // Not a compaction before the first answer: there is nothing to sum up
      // until that turn ends, so it waits for it.
      else if (
        how === "stop" && get().streamingByKey[key] &&
        (session.sessionId || !compactRequest(text, images, session.workspacePath))
      ) {
        void get().sendQueuedNow(id, key);
      }
      // The turn ended between the key press and here: nobody else will look.
      else if (!get().streamingByKey[key]) resumeQueue(key);
      // An engine that cannot take it leaves it in the queue: nobody asked for a stop.
      else if (how === "steer") void get().steerQueued(id, key);
    },

    sendFromChat,

    removeQueued: (id, key) => {
      const targetKey = resolveKey(key, get().active);
      if (!targetKey) return;
      set((s) => {
        const prev = s.bySession[targetKey];
        if (!prev) return {};
        return {
          bySession: {
            ...s.bySession,
            [targetKey]: {
              ...prev,
              queue: prev.queue.filter((item) => item.id !== id),
            },
          },
        };
      });
    },
    moveQueued: (id, index, key) => {
      const targetKey = resolveKey(key, get().active);
      if (!targetKey) return;
      patchQueue(targetKey, (queue) => {
        const from = queue.findIndex((item) => item.id === id);
        if (from < 0 || from === index || index < 0 || index >= queue.length) return queue;
        const next = queue.filter((item) => item.id !== id);
        next.splice(index, 0, queue[from]!);
        return next;
      });
    },
    editQueued: (id, draft) => {
      const key = keyOfQueued(id);
      if (!key) return;
      patchQueue(key, (queue) => queue.map((item) => (item.id === id ? { ...item, editing: draft ?? undefined } : item)));
      // Its turn may have come while it was being changed.
      if (draft === null) drainIfIdle(key);
    },
    rewriteQueued: (id, text) => {
      const key = keyOfQueued(id);
      if (!key) return;
      patchQueue(key, (queue) => queue.flatMap((item) => {
        if (item.id !== id) return [item];
        return text.trim() || item.images.length > 0 ? [{ ...item, text, editing: undefined, refused: undefined }] : [];
      }));
      drainIfIdle(key);
    },
    resumeQueue: (key) => {
      const targetKey = resolveKey(key, get().active);
      if (targetKey) resumeQueue(targetKey);
    },
    clearQueue: (key) => {
      const targetKey = resolveKey(key, get().active);
      if (!targetKey) return;
      set((s) => {
        const prev = s.bySession[targetKey];
        if (!prev || prev.queue.length === 0) return {};
        return {
          bySession: {
            ...s.bySession,
            [targetKey]: { ...prev, queue: [] },
          },
        };
      });
    },

    /** Jump the queue with one message. An engine takes one prompt at a time,
     *  so "now" means stopping the turn in flight; the row moves to the head
     *  and the stop's own park is lifted, so the exit drain sends this message
     *  instead of waiting the turn out. The rows behind it follow on the next
     *  settle. */
    sendQueuedNow: async (id, key) => {
      const targetKey = resolveKey(key, get().active);
      if (!targetKey) return;
      const session = get().bySession[targetKey];
      const item = session?.queue.find((entry) => entry.id === id);
      if (!item || !session) return;
      const running = session.streaming;
      const tab = tabFor(targetKey, item);
      const refusal = tab && refusalOf(tab, item);
      if (refusal) {
        // Not worth stopping a turn for. Those behind do not wait for it.
        refuseQueued(targetKey, id, refusal);
        queueMicrotask(() => drainIfIdle(targetKey));
        return;
      }
      set((s) => {
        const prev = s.bySession[targetKey] ?? EMPTY_SESSION;
        return {
          bySession: {
            ...s.bySession,
            [targetKey]: {
              ...prev,
              queue: [{ ...item, sendAt: undefined, waits: undefined, refused: undefined }, ...prev.queue.filter((entry) => entry.id !== id)],
              interrupted: false,
            },
          },
        };
      });
      if (running) await interruptByKey(targetKey);
      // Asked for by hand: neither the line nor the spending cap holds it.
      sendQueued(targetKey, id);
    },

    steerQueued: async (id, key) => {
      const targetKey = resolveKey(key, get().active);
      const session = get().bySession[targetKey];
      // Not something to read while working: it needs a turn of its own.
      const tab = get().openTabs.find((t) => sessionKey(t.engine, t.sessionId, t.workspacePath) === targetKey);
      if (!session || !tab) return true;
      const isCommand = (entry: QueuedMessage) => compactRequest(entry.text, entry.images, tab.workspacePath) !== null;
      const item = id === undefined
        ? session.queue.find((entry) => !entry.steerId && entry.editing === undefined && entry.sendAt === undefined && !isCommand(entry))
        : session.queue.find((entry) => entry.id === id);
      if (!item || item.steerId) return true;
      if (!session.streaming) {
        await get().sendQueuedNow(item.id, targetKey);
        return true;
      }
      if (!canSteer(tab.engine)) return false;
      // Left in its place: "without stopping" must not stop the turn.
      if (isCommand(item)) return true;
      const runId = [...runRouting].findLast(([, routed]) => routed === targetKey)?.[0];
      if (!runId) return true;
      const steerId = crypto.randomUUID();
      const mark = (value: string | undefined) => patchQueue(targetKey, (queue) =>
        queue.map((entry) => (entry.id === item.id ? { ...entry, steerId: value } : entry)));
      mark(steerId);
      try {
        await ipc.steerSession({
          engine: tab.engine,
          workspacePath: tab.workspacePath,
          sessionId: runId,
          messageId: steerId,
          prompt: item.text,
          imagePaths: item.images,
        });
        // The turn that runs now has the user's words too.
        if (item.hop === undefined) {
          noteTurn(targetKey, 0);
          grantCitedIn(item.text, targetKey, tab);
        } else noteTurn(targetKey, Math.max(hopOf(targetKey), item.hop));
      } catch {
        // The turn just ended, or does not listen yet: it keeps its place.
        mark(undefined);
        if (!get().streamingByKey[targetKey]) drainIfIdle(targetKey);
      }
      return true;
    },

    interrupt: async (target, runId) => {
      if (runId !== undefined) return interruptOwnedRun(runId);
      const key = keyOfTarget(target === undefined ? get().active : target, null);
      if (!key) return;
      await interruptByKey(key);
    },

    compactContext: async (key?: string, options?: { trigger?: "manual" | "threshold"; keep?: string }) => {
      const { active, streamingByKey, openTabs } = get();
      const targetKey =
        key ??
        (active
          ? sessionKey(active.engine, active.sessionId, active.workspacePath)
          : "");
      if (!targetKey) return;
      if (streamingByKey[targetKey]) return;
      const targetTab =
        openTabs.find(
          (t) =>
            sessionKey(t.engine, t.sessionId, t.workspacePath) === targetKey,
        ) ?? active;
      if (!targetTab) return;

      // Track the compaction turn completion so callers (and UI) can await it.
      let cleanup: (() => void) | undefined;
      const completionPromise = new Promise<void>((resolve) => {
        let started = false;
        let timeoutId: ReturnType<typeof setTimeout> | null = null;
        const unsub = subscribe(() => {
          const currentStreaming = get().streamingByKey;
          const isStreaming = Boolean(
            currentStreaming[targetKey] ||
              (targetTab.sessionId &&
                currentStreaming[
                  sessionKey(
                    targetTab.engine,
                    targetTab.sessionId,
                    targetTab.workspacePath,
                  )
                ]),
          );
          if (isStreaming) {
            started = true;
          } else if (started) {
            done();
          }
        });

        const done = () => {
          if (timeoutId) clearTimeout(timeoutId);
          unsub();
          resolve();
        };

        timeoutId = setTimeout(done, 120_000);
        cleanup = () => {
          if (timeoutId) clearTimeout(timeoutId);
          unsub();
        };
      });

      try {
        if (!(await sendCompaction(targetTab, options?.trigger ?? "manual", options?.keep))) {
          cleanup?.();
          return;
        }
      } catch (error) {
        cleanup?.();
        throw error;
      }

      await completionPromise;
      // After compaction turn finishes, wait briefly for engine to persist session file,
      // then refresh session usage snapshot.
      await new Promise((r) => setTimeout(r, 400));
      const latestTab =
        get().openTabs.find(
          (t) =>
            sessionKey(t.engine, t.sessionId, t.workspacePath) === targetKey,
        ) ?? get().active;
      const finalKey = latestTab
        ? sessionKey(
            latestTab.engine,
            latestTab.sessionId,
            latestTab.workspacePath,
          )
        : targetKey;
      await get().refreshSessionUsage(finalKey);
      // The settle paths clear the flag as well. A big chat can take longer
      // than the subscription waits: while the turn runs it is still summing up.
      const settled = get().bySession[targetKey];
      if (settled?.compaction?.automatic === false && !settled.streaming) {
        patchSession(set, targetKey, { compaction: null });
      }
    },

    refreshSessionUsage: async (key?: string) => {
      const { active, openTabs } = get();
      const targetKey =
        key ??
        (active
          ? sessionKey(active.engine, active.sessionId, active.workspacePath)
          : "");
      if (!targetKey) return;
      // A background/closed tab must never fall back to the active session.
      const targetTab = openTabs.find(
        (t) => sessionKey(t.engine, t.sessionId, t.workspacePath) === targetKey,
      );
      const slashIdx = targetKey.indexOf("/");
      const engine = targetTab?.engine ?? targetKey.slice(0, slashIdx);
      const sessionId = targetTab?.sessionId ?? targetKey.slice(slashIdx + 1);
      if (targetKey.startsWith("new:") || slashIdx < 1 || !engine || !sessionId) return;
      const before = get().bySession[targetKey];
      if (!before) return;
      const beforeTotal = parseUsage(before.usage)?.total ?? null;

      try {
        // The engine flushes a turn's final usage into the transcript file a
        // moment after the settle event fires, so a read that still shows the
        // pre-turn snapshot is retried briefly instead of leaving the meter
        // stale. A read that resolves *behind* a newer live report is dropped
        // outright — live data wins and the file catches up on a later
        // refresh; patching it back would resurrect the stale totals and drop
        // the live context window.
        //
        // "Newer" is decided by object identity, not by comparing totals: a
        // claude result line carries the turn's *summed* billing (every
        // request of the turn added up), so the settled value is always
        // larger than the file's occupancy snapshot. A magnitude test would
        // therefore read every claude re-read as stale and leave the meter
        // parked on the sum, far past the window it is measured against.
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const page = await loadHistoryPage(engine, sessionId, 100);
          const latestUsage =
            [...page.messages].reverse().find((m) => m.usage)?.usage ?? page.latestUsage ?? null;
          if (!latestUsage) return;
          const current = get().bySession[targetKey]?.usage;
          // A report that landed while this read was in flight replaced the
          // usage object; anything else left it untouched (patches spread the
          // session and pass `usage` through by reference).
          if (current !== before.usage) return;
          const latestTotal = parseUsage(latestUsage)?.total ?? null;
          if (beforeTotal !== null && latestTotal === beforeTotal && attempt < 2) {
            const wait = Promise.withResolvers<void>();
            setTimeout(wait.resolve, 300);
            await wait.promise;
            continue;
          }
          // The transcript carries the API's per-message usage and no window;
          // only the live result line reports one. Keep the window already
          // known for this session so the gauge holds its scale.
          patchSession(set, targetKey, {
            usage: mergeUsage(latestUsage, current),
          });
          return;
        }
      } catch (error) {
        console.error("Failed to refresh session usage:", error);
      }
    },
  };
}
