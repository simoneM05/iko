import { Button } from "@thock/ui/components/base/buttons/button";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ConversationWelcome } from "./ConversationWelcome";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useShallow } from "zustand/react/shallow";
import type { ComposerInputHandle } from "../../../components/application/ai-chat/ai-chat-composer";
import { AddMenu } from "../../../components/application/ai-chat/add-menu";
import { EffortMenu } from "../../../components/application/ai-chat/effort-menu";
import { DEFAULT_EFFORT } from "../../../components/application/ai-chat/effort-levels";
import { PermissionMenu } from "../../../components/application/ai-chat/permission-menu";
import type { ComposerPermission } from "../../../components/application/ai-chat/permission-menu";
import {
  CliMenu,
  type EffortLevel,
  type ModelOption,
} from "../../../components/application/ai-chat/cli-menu";
import {
  effectivePermission,
  useChatStore,
  sessionKey,
  type ActiveSession,
  type QueuedMessage,
} from "../store";
import type { SessionState } from "../store/stream";

import { MessageTimeline } from "./MessageTimeline";
import { useTimelineVisible } from "./timeline-visibility";
import { ConversationFooter } from "./ConversationFooter";
import { useComposerActions } from "./use-composer-actions";
import { filterEngineOptions, lockEngineOptions, orderEngineOptions } from "./engine-options";
import { useCliNavOrder } from "@thock/ipc/cli-nav-order";
import { ErrorBanner } from "./ErrorBanner";
import { AuthRequiredCard } from "./AuthRequiredCard";
import { signInRefusal } from "../sign-in-refusal";
import { SideQuestionPanel } from "./SideQuestionPanel";
import { useBranchSwitcher } from "./use-branch-switcher";
import { useComposerImages } from "./use-composer-images";
import { useEngineModels } from "./use-engine-models";
import { useTabModelDisplay } from "./use-tab-model-display";
import type { EngineInfo } from "@thock/ipc";
import type { OmpServiceTier } from "@thock/ipc/omp-service-tier";
import { parseUsage } from "../usage";
import { rememberContextWindow, resolveContextMax } from "../context-window-memory";
import { SessionScope } from "../split/session-scope";


const EMPTY_QUEUE: QueuedMessage[] = [];

/** Keep the most recently visited session timelines mounted (hidden via
 *  visibility:hidden on fixed absolute layers) so switching between recent tabs
 *  skips full DOM teardown/Markdown reparse and preserves native scrollTop.
 *  Closed tabs and entries beyond this cap unmount immediately to bound RAM. */
const MAX_KEPT_TIMELINES = 4;

interface KeptTimelineEntry {
  key: string;
  session: ActiveSession;
}

/** One session's message list with its own bySession subscription and frozen
 *  SessionScope: stream flushes stay inside this subtree, and hidden kept
 *  timelines freeze their snapshot reference so background streaming triggers
 *  zero React re-renders until the tab becomes visible again. */
const KeptSessionTimeline = memo(function KeptSessionTimeline({
  entry,
  visible,
  onLoadEarlier,
}: {
  entry: KeptTimelineEntry;
  visible: boolean;
  onLoadEarlier: (sessionKey: string) => void;
}) {
  const frozenRef = useRef<SessionState | undefined>(undefined);
  const session = useChatStore((s) => {
    const live = s.bySession[entry.key];
    // A surface may start hidden. Defer the first snapshot until it is
    // shown, and release a removed session even while hidden.
    if (visible || !live) frozenRef.current = live;
    return frozenRef.current;
  });
  const handleLoadEarlier = useCallback(
    () => onLoadEarlier(entry.key),
    [onLoadEarlier, entry.key],
  );
  if (!session) return null;
  return (
    <SessionScope session={entry.session}>
      <div
        aria-hidden={!visible}
        className={
          visible
            ? "absolute inset-0 flex flex-col"
            : "invisible pointer-events-none absolute inset-0 flex flex-col"
        }
      >
        <MessageTimeline
          session={session}
          streaming={session.streaming}
          onLoadEarlier={handleLoadEarlier}
          workspacePath={entry.session.workspacePath}
          visible={visible}
        />
      </div>
    </SessionScope>
  );
});

/** LRU stack of kept session timelines inside one conversation pane.
 *  DOM insertion order stays strictly monotonic — existing items are never
 *  reordered on activation, because React translates child reordering into
 *  appendChild/insertBefore which resets scrollTop to 0 in browsers. */
const SessionTimeline = memo(function SessionTimeline({
  active,
  activeKey,
  onLoadEarlier,
}: {
  active: ActiveSession | null;
  activeKey: string;
  onLoadEarlier: (sessionKey: string) => void;
}) {
  const surfaceVisible = useTimelineVisible();
  const openTabs = useChatStore((s) => s.openTabs);
  const lruTickRef = useRef(0);
  const lruRankRef = useRef(new Map<string, number>());
  const [kept, setKept] = useState<KeptTimelineEntry[]>(() =>
    active && activeKey ? [{ key: activeKey, session: active }] : [],
  );

  // Reconcile kept entries during render so newly activated tabs mount in the
  // same commit with no blank frame, while preserving relative DOM order.
  let nextKept = kept;
  const openKeys = new Set(
    openTabs.map((t) => sessionKey(t.engine, t.sessionId, t.workspacePath)),
  );
  const filtered = kept.filter(
    (entry) => entry.key === activeKey || openKeys.has(entry.key),
  );
  if (filtered.length !== kept.length) nextKept = filtered;

  if (active && activeKey) {
    const index = nextKept.findIndex((entry) => entry.key === activeKey);
    if (index !== -1 && nextKept[index].session !== active) {
      // Same key, updated tab (a scan corrected its workspace path): swap the
      // entry in place so its DOM position, and with it scrollTop, is kept.
      nextKept = nextKept.map((entry, i) =>
        i === index ? { key: activeKey, session: active } : entry,
      );
    }
    if (index === -1) {
      let base = nextKept;
      if (base.length >= MAX_KEPT_TIMELINES) {
        let victimIdx = 0;
        let victimRank = Infinity;
        for (let i = 0; i < base.length; i += 1) {
          const rank = lruRankRef.current.get(base[i].key) ?? 0;
          if (rank < victimRank) {
            victimRank = rank;
            victimIdx = i;
          }
        }
        base = [...base.slice(0, victimIdx), ...base.slice(victimIdx + 1)];
      }
      nextKept = [...base, { key: activeKey, session: active }];
    }
  }

  if (nextKept !== kept) {
    setKept(nextKept);
  }

  // Record LRU recency for eviction and drop stale keys when a tab closes.
  useLayoutEffect(() => {
    if (activeKey) {
      lruRankRef.current.set(activeKey, ++lruTickRef.current);
    }
    const open = new Set(
      openTabs.map((t) => sessionKey(t.engine, t.sessionId, t.workspacePath)),
    );
    for (const k of Array.from(lruRankRef.current.keys())) {
      if (k !== activeKey && !open.has(k)) {
        lruRankRef.current.delete(k);
      }
    }
  }, [activeKey, openTabs]);

  if (nextKept.length === 0) return null;
  return (
    <>
      {nextKept.map((entry) => (
        <KeptSessionTimeline
          key={entry.key}
          entry={entry}
          visible={surfaceVisible && entry.key === activeKey}
          onLoadEarlier={onLoadEarlier}
        />
      ))}
    </>
  );
});

/** Timeline (with the session error banner) for an open session, or the
 *  no-session placeholder. */
function ConversationBody({
  active,
  hasSession,
  sessionError,
  sessionKey: key,
  onDismissError,
  onLoadEarlier,
}: {
  active: ActiveSession | null;
  hasSession: boolean;
  sessionError: string | null;
  sessionKey: string;
  onDismissError: () => void;
  onLoadEarlier: (sessionKey: string) => void;
}) {
  // Before the first message ConversationWelcome says where the new
  // conversation runs, or what is missing (no project yet).
  const showTimeline = Boolean(active && hasSession);
  const refusal = signInRefusal(sessionError);
  return (
    <>
      {showTimeline && active && refusal !== null && (
        <AuthRequiredCard
          className="mx-4 mt-3"
          engine={active.engine}
          text={refusal}
          onDismiss={onDismissError}
          onResend={() => void useChatStore.getState().resendLastUser(key)}
        />
      )}
      {showTimeline && sessionError && refusal === null && (
        <ErrorBanner className="mx-4 mt-3" message={sessionError} onDismiss={onDismissError} />
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {!showTimeline && <ConversationWelcome active={active} />}
        <SessionTimeline
          active={showTimeline ? active : null}
          activeKey={showTimeline ? key : ""}
          onLoadEarlier={onLoadEarlier}
        />
        <SideQuestionPanel session={active} />
      </div>
    </>
  );
}

/** Composer menu slots (add / CLI / permission) plus the all-engines-disabled
 * state, memoized so per-keystroke draft updates don't rebuild the menus. */
function useConversationMenus({
  engines,
  engineInfo,
  activeEngine,
  lockedEngine,
  onPickFiles,
  onPickFolders,
  onPickSkills,
  modelsByEngine,
  displayModels,
  displayEfforts,
  channelsByEngine,
  displayProviders,
  ompServiceTier,
  codexServiceTier,
  permission,
  setActiveEngine,
  setPermission,
  setModel,
  setEffort,
  setProvider,
  setOmpServiceTier,
  setCodexServiceTier,
  refreshModels,
  modelPickerOpened,
  loadingEngines,
}: {
  engines: EngineInfo[];
  engineInfo: EngineInfo | undefined;
  activeEngine: string;
  /** Engine of a conversation that has started: it cannot change any more. */
  lockedEngine: string | undefined;
  onPickFiles: () => void;
  onPickFolders: () => void;
  /** "Skills" add-menu row: opens the composer's `/` command picker. */
  onPickSkills: () => void;
  modelsByEngine: Record<string, ModelOption[]>;
  displayModels: Record<string, string>;
  displayEfforts: Record<string, EffortLevel>;
  channelsByEngine: Record<string, { id: string; label: string }[]>;
  displayProviders: Record<string, string>;
  ompServiceTier: OmpServiceTier;
  codexServiceTier: OmpServiceTier;
  permission: ComposerPermission;
  setActiveEngine: (engine: string) => void;
  setPermission: (permission: ComposerPermission) => void;
  setModel: (engine: string, model: string) => Promise<void>;
  setEffort: (engine: string, effort: EffortLevel) => Promise<void>;
  setProvider: (engine: string, providerId: string) => Promise<void>;
  setOmpServiceTier: (tier: OmpServiceTier) => Promise<void>;
  setCodexServiceTier: (tier: OmpServiceTier) => Promise<void>;
  refreshModels: () => Promise<void>;
  modelPickerOpened: () => void;
  loadingEngines: readonly string[];
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // Disabled-in-settings and uninstalled CLIs leave the picker entirely.
  // Order follows the drag order of the CLI management rail in Settings (same
  // localStorage); dragging there updates this through useCliNavOrder's
  // change event.
  const cliNavOrder = useCliNavOrder();
  const cliOptions = useMemo(
    () => lockEngineOptions(orderEngineOptions(filterEngineOptions(engines, t), cliNavOrder), lockedEngine, t),
    [engines, t, cliNavOrder, lockedEngine],
  );
  // Every CLI is switched off in settings: swap the picker for a placeholder
  // that deep-links to the CLI config page.
  const noEnabledEngines = engines.length > 0 && cliOptions.length === 0;
  const handleModelChange = useCallback(
    (engine: string, m: string) => void setModel(engine, m),
    [setModel],
  );
  const handleEffortChange = useCallback(
    (engine: string, level: EffortLevel) => void setEffort(engine, level),
    [setEffort],
  );
  const handleChannelChange = useCallback(
    (engine: string, id: string) => void setProvider(engine, id),
    [setProvider],
  );


  // Files and folders work for every engine: non-image picks become @mentions
  // (plain text), and image picks on an engine without image input surface
  // the unsupported banner instead of being silently dropped — so the menu
  // stays enabled regardless of supportsImages.
  const addMenu = useMemo(
    () => <AddMenu onPickFiles={onPickFiles} onPickFolders={onPickFolders} onPickSkills={onPickSkills} />,
    [onPickFiles, onPickFolders, onPickSkills],
  );
  const cliMenu = useMemo(
    () =>
      noEnabledEngines ? (
        <Button
          variant="ghost"
          size="xs"
          onClick={() => navigate("/settings?page=cli:claude")}
        >
          {t("chat.noEngineEnabled")}
        </Button>
      ) : (
        <CliMenu
          options={cliOptions}
          value={activeEngine}
          onChange={setActiveEngine}
          modelsByEngine={modelsByEngine}
          models={displayModels}
          onModelChange={handleModelChange}
          channelsByEngine={channelsByEngine}
          selectedChannels={displayProviders}
          onChannelChange={handleChannelChange}
          onRefreshModels={refreshModels}
          onOpened={modelPickerOpened}
          loadingEngines={loadingEngines}
        />
      ),
    [
      noEnabledEngines,
      navigate,
      t,
      cliOptions,
      activeEngine,
      setActiveEngine,
      modelsByEngine,
      displayModels,
      handleModelChange,
      channelsByEngine,
      displayProviders,
      handleChannelChange,
      refreshModels,
      modelPickerOpened,
      loadingEngines,
    ],
  );
  const effortMenu = useMemo(
    () =>
      noEnabledEngines ? undefined : (
        <EffortMenu
          engine={activeEngine}
          model={displayModels[activeEngine] ?? ""}
          value={displayEfforts[activeEngine] ?? DEFAULT_EFFORT}
          onChange={(level) => handleEffortChange(activeEngine, level)}
          serviceTier={activeEngine === "codex" ? codexServiceTier : ompServiceTier}
          onServiceTierChange={activeEngine === "codex" ? setCodexServiceTier : setOmpServiceTier}
        />
      ),
    [noEnabledEngines, activeEngine, displayModels, displayEfforts, handleEffortChange, codexServiceTier, setCodexServiceTier, ompServiceTier, setOmpServiceTier],
  );
  const permissionMenu = useMemo(
    () => (
      <PermissionMenu
        value={effectivePermission(engines, activeEngine, permission)}
        onChange={setPermission}
        supported={engineInfo?.permissions}
      />
    ),
    [engines, activeEngine, permission, setPermission, engineInfo],
  );

  return { addMenu, cliMenu, effortMenu, permissionMenu, noEnabledEngines };
}

/** Conversation column: timeline, message queue, composer, status bar. The
 * high-frequency session/draft subscriptions live here so streaming deltas
 * (one store write per animation frame) re-render only this subtree — never
 * the sidebar, tab strip, or side panel. */
export const ChatConversation = memo(function ChatConversation({
  active,
  engines,
  composerInputRef,
}: {
  active: ActiveSession | null;
  engines: EngineInfo[];
  composerInputRef: React.RefObject<ComposerInputHandle | null>;
}) {
  const key = active
    ? sessionKey(active.engine, active.sessionId, active.workspacePath)
    : "";
  // Key-scoped, LOW-frequency slices only: streaming flips at turn start/end,
  // queue/error/usage change on discrete actions. The per-flush messages
  // array is subscribed inside SessionTimeline so stream deltas re-render
  // only that subtree — never the composer, queue bar, or status bar here.
  const streaming = useChatStore((s) =>
    key ? (s.bySession[key]?.streaming ?? false) : false,
  );
  const sessionError = useChatStore((s) =>
    key ? (s.bySession[key]?.error ?? null) : null,
  );
  const dismissSessionError = useChatStore((s) => s.dismissSessionError);
  const queue = useChatStore((s) =>
    key ? (s.bySession[key]?.queue ?? EMPTY_QUEUE) : EMPTY_QUEUE,
  );
  const sessionUsage = useChatStore((s) =>
    key ? s.bySession[key]?.usage : undefined,
  );
  const hasSession = useChatStore((s) => key in s.bySession);
  const draft = useChatStore((s) => s.drafts[key] ?? "");
  const sendShortcut = useChatStore((s) => s.sendShortcut);
  // Engine/effort/model prefs: low-frequency, grouped into one shallow watch.
  const { activeEngine, efforts, models, providers, ompServiceTier, codexServiceTier } = useChatStore(
    useShallow((s) => ({
      activeEngine: s.activeEngine,
      efforts: s.efforts,
      ompServiceTier: s.ompServiceTier,
      codexServiceTier: s.codexServiceTier,
      models: s.models,
      providers: s.providers,
    })),
  );
  const {
    setActiveEngine,
    setEffort,
    setOmpServiceTier,
    setCodexServiceTier,
    setModel,
    setProvider,
    pinModels,
    loadEarlier,
    removeQueued,
    moveQueued,
    editQueued,
    rewriteQueued,
    sendQueuedNow,
    clearQueue,
  } = useChatStore(
    useShallow((s) => ({
      setActiveEngine: s.setActiveEngine,
      setEffort: s.setEffort,
      setOmpServiceTier: s.setOmpServiceTier,
      setCodexServiceTier: s.setCodexServiceTier,
      setModel: s.setModel,
      setProvider: s.setProvider,
      pinModels: s.pinModels,
      loadEarlier: s.loadEarlier,
      removeQueued: s.removeQueued,
      moveQueued: s.moveQueued,
      editQueued: s.editQueued,
      rewriteQueued: s.rewriteQueued,
      sendQueuedNow: s.sendQueuedNow,
      clearQueue: s.clearQueue,
    })),
  );
  const {
    branch,
    branches,
    branchRepoName,
    branchError,
    handleBranchSelect,
    handleBranchCreate,
    dismissBranchError,
  } = useBranchSwitcher(active);
  // Permission mode lives in the store (persisted) and flows into every
  // send; engines that cannot honor the selected mode fall back to their
  // first supported one, which is what the chip displays.
  const permission = useChatStore((s) => s.permission);
  const setPermission = useChatStore((s) => s.setPermission);

  // Session-scoped, exactly like the draft below: this component instance
  // outlives tab switches (SplitLayout swaps `active` on the same instance),
  // so attachments cannot live in its local state. With no tab open `key` is
  // the unbound "" — pasted pictures wait there for the first new chat.
  const {
    images,
    previews,
    imageError,
    clearImages,
    pasteImages,
    importImageFiles,
    dismissImageError,
    texts,
    pasteText,
    changeText,
    addFiles,
    refs,
    removeAttachment,
    followText,
  } = useComposerImages(key, composerInputRef);

  const { displayModels, displayEfforts, displayProviders, contextModel } = useTabModelDisplay({
    active,
    activeEngine,
    sessionKey: key,
    models,
    efforts,
    providers,
  });

  const {
    catalogs,
    modelsByEngine,
    channelsByEngine,
    refresh: refreshModels,
    pickerOpened: modelPickerOpened,
    pendingEngines,
  } = useEngineModels(engines, models, pinModels, displayProviders);
  const loadingEngines = useMemo(
    () => Object.keys(pendingEngines),
    [pendingEngines],
  );

  // Conversation-reported window (Codex token_count, Claude's modelUsage)
  // wins; a fresh session starts from the last window this engine+model was
  // seen reporting; the model catalog is the fallback for engines that never
  // report one, and the shared constant is the last resort.
  const contextMax = resolveContextMax({
    usage: sessionUsage,
    engine: activeEngine,
    model: contextModel,
    catalogWindow: (catalogs[activeEngine]?.models ?? []).find(
      (m) => m.id === contextModel,
    )?.contextWindow,
  });
  const observedWindow = parseUsage(sessionUsage)?.contextWindow;
  useEffect(() => {
    if (observedWindow) {
      rememberContextWindow(activeEngine, contextModel, observedWindow);
    }
  }, [observedWindow, activeEngine, contextModel]);

  const engineInfo = engines.find((e) => e.id === activeEngine);
  const supportsImages = engineInfo?.supportsImages ?? false;

  const handleLoadEarlier = useCallback(
    (targetKey: string) => void loadEarlier(targetKey),
    [loadEarlier],
  );
  const handleDismissSessionError = useCallback(
    () => dismissSessionError(key),
    [dismissSessionError, key],
  );

  // Queue actions are issued with this column's session key: in split view
  // each cell manages its own queue.
  const handleRemoveQueued = useCallback(
    (id: string) => removeQueued(id, key),
    [removeQueued, key],
  );
  const handleMoveQueued = useCallback(
    (id: string, index: number) => moveQueued(id, index, key),
    [moveQueued, key],
  );
  const handleSendQueuedNow = useCallback(
    (id: string) => void sendQueuedNow(id, key),
    [sendQueuedNow, key],
  );
  const handleSteerQueued = useCallback(
    (id: string) => void useChatStore.getState().steerQueued(id, key),
    [key],
  );
  const stopped = useChatStore((s) => s.bySession[key]?.interrupted === true && !s.bySession[key]?.streaming);
  const handleResumeQueue = useCallback(() => useChatStore.getState().resumeQueue(key), [key]);
  const handleClearQueue = useCallback(
    () => clearQueue(key),
    [clearQueue, key],
  );

  const {
    submit,
    handleDraftChange,
    handleAddAttachments,
    handleAddFolders,
    handleDroppedPaths,
    handleStop,
    handlePickSkills,
  } = useComposerActions({
    active,
    sessionKey: key,
    streaming,
    images,
    texts,
    refs,
    clearImages,
    importImageFiles,
    addFiles,
    supportsImages,
    composerInputRef,
    followText,
  });
  const { addMenu, cliMenu, effortMenu, permissionMenu, noEnabledEngines } =
    useConversationMenus({
      engines,
      engineInfo,
      activeEngine,
      lockedEngine: active?.sessionId ? active.engine : undefined,
      modelsByEngine,
      onPickFiles: handleAddAttachments,
      onPickFolders: handleAddFolders,
      onPickSkills: handlePickSkills,
      displayModels,
      displayEfforts,
      channelsByEngine,
      displayProviders,
      ompServiceTier,
      codexServiceTier,
      permission,
      setActiveEngine,
      setPermission,
      setModel,
      setEffort,
      setProvider,
      setOmpServiceTier,
      setCodexServiceTier,
      refreshModels,
      modelPickerOpened,
      loadingEngines,
    });

  return (
    <SessionScope session={active}>
      <ConversationBody
        active={active}
        hasSession={hasSession}
        sessionError={sessionError}
        sessionKey={key}
        onDismissError={handleDismissSessionError}
        onLoadEarlier={handleLoadEarlier}
      />

      <ConversationFooter
        active={active}
        model={displayModels[activeEngine]}
        provider={displayProviders[activeEngine]}
        texts={texts}
        onPasteText={pasteText}
        onChangeText={changeText}
        queue={queue}
        onRemoveQueued={handleRemoveQueued}
        onMoveQueued={handleMoveQueued}
        onEditQueued={editQueued}
        onRewriteQueued={rewriteQueued}
        onSendQueuedNow={handleSendQueuedNow}
        onSteerQueued={handleSteerQueued}
        onClearQueued={handleClearQueue}
        onResumeQueue={stopped ? handleResumeQueue : undefined}
        imageError={imageError}
        branchError={branchError}
        onDismissImageError={dismissImageError}
        onDismissBranchError={dismissBranchError}
        previews={previews}
        references={refs}
        onRemoveAttachment={removeAttachment}
        draft={draft}
        onDraftChange={handleDraftChange}
        onSubmit={submit}
        sendShortcut={sendShortcut}
        onStop={handleStop}
        streaming={streaming}
        noEnabledEngines={noEnabledEngines}
        composerInputRef={composerInputRef}
        addMenu={addMenu}
        cliMenu={cliMenu}
        effortMenu={effortMenu}
        permissionMenu={permissionMenu}
        supportsImages={supportsImages}
        onPasteImages={pasteImages}
        onPastePaths={active ? handleDroppedPaths : undefined}
        onDropPaths={active ? handleDroppedPaths : undefined}
        onDropFiles={supportsImages ? pasteImages : undefined}
        sessionUsage={sessionUsage}
        contextMax={contextMax}
        branch={branch}
        branches={branches}
        branchRepoName={branchRepoName}
        onBranchSelect={handleBranchSelect}
        onBranchCreate={handleBranchCreate}
      />

    </SessionScope>
  );
});
