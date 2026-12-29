import { SingleUseButton } from "./SingleUseButton";
import { useSingleUse } from "../single-use";
import { ClearedNotice } from "./ClearedNotice";
import { SideQuestionPanel } from "./SideQuestionPanel";
import { closeSideQuestions, useSideQuestions } from "../side-question";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import {
  Composer,
  StatusBar,
  type ComposerInputHandle,
} from "../../../components/application/ai-chat/ai-chat-composer";
import { MessageQueue, QueueSummary } from "../../../components/application/ai-chat/message-queue";
import type { ContextSegment } from "../../../components/application/ai-chat/context-meter";
import type { Artifact, BranchInfo, ContextTarget, Message } from "@thock/ipc";
import type { ActiveSession, QueuedMessage, QueueMoveDirection } from "../store";
import { useChatStore } from "../store";
import { canCompactChats, compactRequest } from "../compaction";
import { ContextMapDialog } from "../context-map/ContextMapDialog";
import { showNewChat } from "../new-chat-cue";
import { canSteer, STEER_KEYS } from "../steer";
import { composerBridgeRef } from "../split/composer-bridge";
import { handoverName, handoverParts, handoverText } from "../handover";
import { newPastedText, type PastedText } from "../pasted-text";
import { EMPTY_ATTACHMENTS } from "../store/attachments";
import { formatClock, limitBackAt, useUsageLimitsStore } from "../usage-limits";
import type { AttachmentRef } from "../attachment-refs";
import { describeRefs } from "./attachment-items";
import { AttachmentPile, type AttachmentItem } from "./AttachmentPile";
import { AttachmentPreview } from "./AttachmentPreview";
import { openCitedChat } from "../handoff/cited-chat";
import { HandoverChip } from "./HandoverChip";
import type { AttachmentPreview as Thumbnail } from "./use-composer-images";
import { RunStatusStrip } from "./RunStatusStrip";
import { PageBar, PageChip, useBigPage } from "../artifact-panel/PageBar";
import { withPageMention } from "../artifact-panel/page-mention";
import { QuestionDock, usePendingQuestion } from "./QuestionDock";
import { PlanReviewDock, usePendingPlanReview } from "./PlanReviewDock";
import { ErrorBanner } from "./ErrorBanner";
import { sessionKey } from "../store";
import { sessionTitle } from "@thock/ipc/session-title";
import { centerColumnClass } from "../chat-column";
import { USAGE_PART_LABEL_KEYS, usageBreakdown } from "./usage-breakdown";
import { useComposerFileDrop } from "./use-composer-file-drop";
import {
  setAutoCompactEnabled,
  setAutoCompactThreshold,
  compactsItself,
  shouldAutoCompact,
  useAutoCompactSettings,
} from "../auto-compact-context";

/** Active session's run status; renders idle placeholders with no session. */
function ActiveRunStatus({ active }: { active: ActiveSession | null }) {
  const key = active ? sessionKey(active.engine, active.sessionId, active.workspacePath) : "";
  const page = useBigPage(key);
  if (page && active) return <ActivePage sessionKey={key} page={page} workspace={active.workspacePath} />;
  return (
    <RunStatusStrip
      sessionKey={key}
      engine={active?.engine ?? ""}
      workspacePath={active?.workspacePath ?? ""}
    />
  );
}

const NO_MESSAGES: Message[] = [];

/** A page fills the conversation: its own row, as wide as it is. */
function ActivePage({ sessionKey: key, page, workspace }: { sessionKey: string; page: Artifact; workspace: string }) {
  const streaming = useChatStore((s) => s.bySession[key]?.streaming ?? false);
  // Its versions are named by the questions, which do not change while a reply arrives.
  const questions = useChatStore(useShallow((s) => (s.bySession[key]?.messages ?? NO_MESSAGES).filter((message) => message.role === "user")));
  return <PageBar sessionKey={key} page={page} messages={questions} workspace={workspace} working={streaming} />;
}

/** What is attached to the message being written: the pile, the chips that
 *  cite it and the preview either of them opens. */
function useComposerAttachments({ sessionKey: key, refs, texts, previews, workspacePath, onChangeText, onRemove }: {
  sessionKey: string;
  refs: readonly AttachmentRef[];
  texts: readonly PastedText[];
  previews: Record<string, Thumbnail>;
  workspacePath: string;
  onChangeText: (id: string, text: string) => void;
  onRemove: (ref: AttachmentRef) => void;
}) {
  const { t } = useTranslation();
  const items = useMemo(
    () =>
      describeRefs(refs, {
        texts,
        workspacePath,
        t,
        // A thumbnail that never comes is a file that cannot be read.
        urlOf: (id) => previews[id]?.url ?? null,
        previewOf: (id) => previews[id],
      }),
    [refs, texts, previews, workspacePath, t],
  );
  const [lit, setLit] = useState<string | null>(null);
  const [opened, setOpened] = useState<{ item: AttachmentItem; anchor: HTMLElement } | null>(null);
  // The footer serves the next tab too: a preview stays with its own.
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    setOpened(null);
    setLit(null);
  }
  const openReference = useCallback(
    (token: string, anchor: HTMLElement) => {
      const item = items.find((entry) => entry.token === token);
      const path = anchor.getAttribute("data-file-path");
      // A file mentioned without being attached opens the same way.
      if (item?.chat) openCitedChat(item.chat, item.name);
      else if (item) setOpened({ item, anchor });
      else if (path) setOpened({ item: { kind: "file", id: path, name: anchor.textContent ?? path, token, detail: "" }, anchor });
    },
    [items],
  );
  const current = opened && (items.find((item) => item.token === opened.item.token) ?? opened.item);
  const preview = current && opened && (
    <AttachmentPreview
      key={current.token}
      item={current}
      anchor={opened.anchor}
      workspacePath={workspacePath}
      onClose={() => setOpened(null)}
      onChangeText={onChangeText}
    />
  );
  // What comes from another chat is not a sheet of the pile: it has its chip,
  // above the field or in the sentence.
  const chips = texts.flatMap((text) => {
    const ref = refs.find((entry) => entry.id === text.id);
    if (!text.handover || !ref) return [];
    return <HandoverChip key={text.id} sessionKey={key} pasted={text} handover={text.handover} name={ref.name} onRemove={() => onRemove(ref)} />;
  });
  const sheets = items.filter((item) => !item.chat && !texts.some((text) => text.handover && text.id === item.id));
  const pile = sheets.length > 0 && (
    <AttachmentPile
      items={sheets}
      lit={lit}
      onOpen={(item, anchor) => setOpened({ item, anchor })}
      onRemove={onRemove}
      className="mr-2.5 ml-1"
    />
  );
  return { items, pile, chips, preview, openReference, setLit };
}

/** Composer with its slot menus, disabled state, and image-paste wiring. */
function FooterComposer({
  active,
  draft,
  onDraftChange,
  onSubmit,
  sendShortcut,
  onStop,
  streaming,
  noEnabledEngines,
  references,
  texts,
  previews,
  onChangeText,
  onRemoveAttachment,
  model,
  official,
  onPasteText,
  composerInputRef,
  addMenu,
  cliMenu,
  supportsImages,
  onPasteImages,
  onPastePaths,
}: {
  active: ActiveSession | null;
  draft: string;
  onDraftChange: (value: string) => void;
  onSubmit: (value: string, sendAt?: number) => void;
  sendShortcut: string;
  onStop: () => void;
  streaming: boolean;
  noEnabledEngines: boolean;
  references: readonly AttachmentRef[];
  texts: readonly PastedText[];
  previews: Record<string, Thumbnail>;
  onChangeText: (id: string, text: string) => void;
  onRemoveAttachment: (ref: AttachmentRef) => void;
  model: string | undefined;
  official: boolean;
  onPasteText: (text: string) => boolean;
  composerInputRef: React.RefObject<ComposerInputHandle | null>;
  addMenu: ReactNode;
  cliMenu: ReactNode;
  supportsImages: boolean;
  onPasteImages: (files: File[]) => void;
  onPastePaths?: (paths: string[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const key = active ? sessionKey(active.engine, active.sessionId, active.workspacePath) : "";
  const page = useBigPage(key);
  const submit = (value: string, sendAt?: number) => onSubmit(withPageMention(key, value), sendAt);
  const attached = useComposerAttachments({
    sessionKey: key,
    refs: references,
    texts,
    previews,
    workspacePath: active?.workspacePath ?? "",
    onChangeText,
    onRemove: onRemoveAttachment,
  });
  const limits = useUsageLimitsStore((s) => (active ? s.byEngine[active.engine] : undefined));
  // Render time is "now", as in LimitsMenu. A channel has its own limits, and
  // this app does not know them.
  const now = Date.now();
  const backAt = official ? limitBackAt(limits, model ?? "", now) : null;
  // The "precondition not met" reason: the send button uses it as tooltip,
  // and the input uses it to replace the misleading "Enter to send", since in
  // that state Enter is dropped by the onKeyDown guard.
  // Do not reuse chat.noEngineEnabled: it says "click to open Settings" and
  // belongs to the nearby button that really opens Settings; here the click
  // is blocked by the guard, so it would be an empty promise.
  const blockedReason = !active
    ? t("chat.sendBlockedNoSession")
    : noEnabledEngines
      ? t("chat.sendBlockedNoEngine")
      : undefined;
  // The placeholder uses the input-voiced "then type here" line; other cases
  // reuse the send button's reason.
  const blockedPlaceholder = !active ? t("chat.inputBlockedNoSession") : blockedReason;
  return (
    <>
    <Composer
      conversationKey={key}
      value={draft}
      onValueChange={onDraftChange}
      onSubmit={submit}
      sendShortcut={sendShortcut === "cmdEnter" ? "cmdEnter" : "enter"}
      onStop={onStop}
      streaming={streaming}
      disabled={!active || noEnabledEngines || (!draft.trim() && references.every((ref) => ref.chat))}
      disabledReason={blockedReason}
      placeholder={blockedPlaceholder}
      inputRef={composerInputRef}
      addMenu={addMenu}
      cliMenu={cliMenu}
      onPasteImages={supportsImages ? onPasteImages : undefined}
      onPastePaths={onPastePaths}
      onPasteText={onPasteText}
      references={attached.items}
      pile={attached.pile}
      chips={page ? [<PageChip key="page" sessionKey={key} page={page} />, ...attached.chips] : attached.chips}
      onReferenceOpen={attached.openReference}
      onReferenceHover={attached.setLit}
      sendLater={
        backAt === null
          ? undefined
          : {
              label: t("chat.sendAt", { time: formatClock(backAt, now, i18n.language) }),
              onSend: (value) => submit(value, backAt),
            }
      }
      workspacePath={active?.workspacePath}
      engine={active?.engine}
    />
    {attached.preview}
    </>
  );
}

/** Tokens the context of a conversation holds now. */
const usedTokens = (segments: readonly ContextSegment[] | undefined) =>
  (segments ?? []).reduce((sum, segment) => sum + segment.tokens, 0);

/** A new chat of the same project that knows where this one got: what it
 *  takes is attached, and leaves with the first message. No model is asked. */
function startAgain(from: ActiveSession, source: ContextTarget | null, sourceTokens: number) {
  const store = useChatStore.getState();
  const { messages, nextBefore } = store.bySession[sessionKey(from.engine, from.sessionId, from.workspacePath)] ?? {};
  const meta = store.sessions.find((s) => s.engine === from.engine && s.sessionId === from.sessionId);
  const parts = handoverParts(messages ?? [], {
    workspacePath: from.workspacePath,
    // Only the last pages are loaded: the first request comes from the list.
    firstRequest: nextBefore == null ? undefined : meta?.preview,
  });
  store.startNewChat(from.workspacePath, from.engine);
  showNewChat(composerBridgeRef, null);
  if (parts.length === 0) return;
  const key = sessionKey(from.engine, null, from.workspacePath);
  const current = useChatStore.getState().composerAttachments[key] ?? EMPTY_ATTACHMENTS;
  const attached: PastedText = {
    ...newPastedText(handoverText(parts), true),
    name: handoverName(meta ? sessionTitle(meta, "") : "") || undefined,
    handover: { parts, source, sourceTokens },
  };
  // A new chat still empty may have one from an earlier click: the last wins.
  const others = (current.texts ?? []).filter((text) => !text.handover);
  store.setComposerAttachments(key, { ...current, texts: [...others, attached] });
}

/** The tray's own row, under the composer: permissions, branch, meters. */
function FooterStatusBar({
  active,
  streaming,
  model,
  provider,
  permissionMenu,
  effortMenu,
  sessionUsage,
  contextMax,
  branch,
  branches,
  branchRepoName,
  onBranchSelect,
  onBranchCreate,
}: {
  active: ActiveSession | null;
  streaming: boolean;
  model: string | undefined;
  /** Channel of the conversation. */
  provider: string | undefined;
  /** Absent while a question or a plan takes the composer's place. */
  permissionMenu?: ReactNode;
  effortMenu?: ReactNode;
  sessionUsage: unknown;
  contextMax: number;
  branch: string | undefined;
  branches: BranchInfo[] | undefined;
  branchRepoName: string | undefined;
  onBranchSelect: (name: string) => void;
  onBranchCreate: (name: string) => void;
}) {
  const { t } = useTranslation();
  // Same denominator as the breakdown card (contextMax), so the ring pill
  // and the card never disagree.
  const usage = useMemo(
    () => usageBreakdown(sessionUsage, contextMax),
    [sessionUsage, contextMax],
  );
  const contextSegments: ContextSegment[] | undefined = useMemo(
    () =>
      usage?.parts.map((p) => ({
        label: t(USAGE_PART_LABEL_KEYS[p.kind]),
        tokens: p.tokens,
      })),
    [usage, t],
  );
  const compactContext = useChatStore((s) => s.compactContext);
  const refreshSessionUsage = useChatStore((s) => s.refreshSessionUsage);
  const [refreshing, setRefreshing] = useState(false);

  // Compact/refresh are issued with this cell's session key: in split view
  // they must not land on the global active session.
  const sessionKeyValue = active
    ? sessionKey(active.engine, active.sessionId, active.workspacePath)
    : "";
  // In-flight compactions are tracked per session key: switching sessions in
  // the same cell does not remount the footer, so a single boolean would
  // carry A's compaction over to B, blocking B's manual and auto compaction
  // until A finishes.
  const [compactingKeys, setCompactingKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const compacting = sessionKeyValue !== "" && compactingKeys.has(sessionKeyValue);
  const autoCompact = useAutoCompactSettings(sessionKeyValue);
  const supportsCompact = useChatStore((s) => canCompactChats(s.engines, active?.engine));
  const started = useChatStore((s) => Boolean(active?.sessionId) || (s.bySession[sessionKeyValue]?.messages.length ?? 0) > 0);
  const autoCompactLatch = useRef<{
    sessionKey: string;
    attemptedAtPct: number | null;
  }>({ sessionKey: "", attemptedAtPct: null });

  // Whoever asked for it (the queue too), a compaction is the attempt at this
  // level: what is used is read again only a moment after it ends, and until
  // then the old figure must not start another one.
  const summingUp = useChatStore((s) => Boolean(s.bySession[sessionKeyValue]?.compaction));
  useEffect(() => {
    if (!summingUp || usage?.pct === undefined) return;
    autoCompactLatch.current = { sessionKey: sessionKeyValue, attemptedAtPct: usage.pct };
  }, [summingUp, sessionKeyValue, usage?.pct]);

  const compactSession = useCallback(
    async (trigger: "manual" | "threshold", keep?: string) => {
      const key = sessionKeyValue;
      if (!key || streaming || compacting) return;
      setCompactingKeys((prev) => new Set(prev).add(key));
      try {
        await compactContext(key, { trigger, keep });
      } finally {
        setCompactingKeys((prev) => {
          if (!prev.has(key)) return prev;
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    },
    [compactContext, compacting, sessionKeyValue, streaming],
  );

  const handleCompact = useCallback((keep?: string) => {
    if (usage?.pct !== undefined && usage.pct >= autoCompact.threshold) {
      autoCompactLatch.current = {
        sessionKey: sessionKeyValue,
        attemptedAtPct: usage.pct,
      };
    }
    void compactSession("manual", keep).catch(() => {});
  }, [autoCompact.threshold, compactSession, sessionKeyValue, usage?.pct]);

  useEffect(() => {
    if (autoCompactLatch.current.sessionKey !== sessionKeyValue) {
      autoCompactLatch.current = { sessionKey: sessionKeyValue, attemptedAtPct: null };
    }

    const usagePct = usage?.pct;
    if (usagePct !== undefined && usagePct < autoCompact.threshold) {
      // Back under the threshold: the next upward crossing is a new event.
      autoCompactLatch.current.attemptedAtPct = null;
    }
    if (
      !sessionKeyValue ||
      !shouldAutoCompact({
        enabled: autoCompact.enabled && supportsCompact && !compactsItself(active?.engine),
        threshold: autoCompact.threshold,
        usagePct,
        streaming,
        compacting,
        attemptedAtPct: autoCompactLatch.current.attemptedAtPct,
      })
    ) {
      return;
    }

    // Arm at the level just tried: a retry needs the context to grow past it,
    // so a failed compaction (or one that left usage above the threshold)
    // neither spins nor disarms the session for good.
    autoCompactLatch.current.attemptedAtPct = usagePct ?? null;
    void compactSession("threshold").catch(() => {});
  }, [
    active?.engine,
    autoCompact.enabled,
    autoCompact.threshold,
    compactSession,
    compacting,
    sessionKeyValue,
    streaming,
    supportsCompact,
    usage?.pct,
  ]);

  const handleRefresh = useCallback(async () => {
    if (!active || refreshing) return;
    setRefreshing(true);
    try {
      await refreshSessionUsage(sessionKeyValue);
    } finally {
      // No minimum-visible-busy delay here: the refresh button's feedback
      // finishes the spin lap (and checks) on its own.
      setRefreshing(false);
    }
  }, [active, refreshing, refreshSessionUsage, sessionKeyValue]);

  // Only Claude Code can say what fills a conversation.
  const target: ContextTarget | null = useMemo(
    () =>
      active?.engine === "claude"
        ? {
            workspacePath: active.workspacePath,
            sessionId: active.sessionId,
            model: model ?? null,
            providerId: provider ?? null,
          }
        : null,
    [active?.engine, active?.workspacePath, active?.sessionId, model, provider],
  );
  // The dialog keeps the conversation it was opened on: this footer also
  // serves the next tab.
  const [dialog, setDialog] = useState<{ target: ContextTarget; key: string } | null>(null);
  const canCompact = Boolean(active) && !streaming && !compacting;

  return (
    <>
    <StatusBar
      permissionMenu={permissionMenu}
      singleUse={<SingleUseButton sessionKey={sessionKeyValue} started={started} />}
      effortMenu={effortMenu}
      branch={branch}
      branches={branches}
      branchRepoName={branchRepoName}
      onBranchSelect={onBranchSelect}
      onBranchCreate={onBranchCreate}
      usagePct={usage?.pct}
      contextMax={contextMax}
      contextSegments={contextSegments}
      onCompactContext={() => handleCompact()}
      onManageContext={target ? () => setDialog({ target, key: sessionKeyValue }) : undefined}
      onFreshStart={active?.sessionId ? () => startAgain(active, target, usedTokens(contextSegments)) : undefined}
      onRefreshUsage={handleRefresh}
      compacting={compacting}
      refreshing={refreshing}
      canCompact={canCompact}
      compactUnsupported={!supportsCompact}
      autoCompact={autoCompact}
      autoCompactDisabled={!sessionKeyValue}
      onAutoCompactEnabledChange={(enabled) => setAutoCompactEnabled(sessionKeyValue, enabled)}
      onAutoCompactThresholdChange={(threshold) => setAutoCompactThreshold(sessionKeyValue, threshold)}
      engine={active?.engine}
      model={model}
      sessionId={active?.sessionId}
    />
    {dialog && (
      <ContextMapDialog
        target={dialog.target}
        sessionKey={dialog.key}
        onCompact={dialog.target.sessionId && dialog.key === sessionKeyValue && canCompact ? handleCompact : undefined}
        onClose={() => setDialog(null)}
      />
    )}
    </>
  );
}

/** Bottom column of the conversation: the message queue, error banners,
 * then the tray with the composer and its own row. */
export function ConversationFooter({
  active,
  model,
  provider,
  texts,
  onPasteText,
  onChangeText,
  queue,
  onRemoveQueued,
  onMoveQueued,
  onEditQueued,
  onRewriteQueued,
  onSendQueuedNow,
  onClearQueued,
  onResumeQueue,
  imageError,
  branchError,
  onDismissImageError,
  onDismissBranchError,
  previews,
  references,
  onRemoveAttachment,
  draft,
  onDraftChange,
  onSubmit,
  sendShortcut,
  onStop,
  streaming,
  noEnabledEngines,
  composerInputRef,
  addMenu,
  cliMenu,
  permissionMenu,
  effortMenu,
  supportsImages,
  onPasteImages,
  onPastePaths,
  onDropPaths,
  onDropFiles,
  sessionUsage,
  contextMax,
  branch,
  branches,
  branchRepoName,
  onBranchSelect,
  onBranchCreate,
}: {
  active: ActiveSession | null;
  /** Model of the conversation's engine. */
  model?: string;
  /** Its channel; none, or the local one, is the CLI's own account. */
  provider?: string;
  /** Long pastes attached to the message. */
  texts: readonly PastedText[];
  onPasteText: (text: string) => boolean;
  onChangeText: (id: string, text: string) => void;
  queue: QueuedMessage[];
  onRemoveQueued: (id: string) => void;
  onMoveQueued: (id: string, direction: QueueMoveDirection) => void;
  onEditQueued?: (id: string, draft: string | null) => void;
  onRewriteQueued?: (id: string, text: string) => void;
  onSendQueuedNow: (id: string) => void;
  onClearQueued?: () => void;
  /** Set while a stop keeps the queue parked. */
  onResumeQueue?: () => void;
  imageError: string | null;
  branchError: string | null;
  onDismissImageError: () => void;
  onDismissBranchError: () => void;
  previews: Record<string, Thumbnail>;
  /** Everything attached to the message being written, named. */
  references: readonly AttachmentRef[];
  onRemoveAttachment: (ref: AttachmentRef) => void;
  draft: string;
  onDraftChange: (value: string) => void;
  onSubmit: (value: string, sendAt?: number) => void;
  sendShortcut: string;
  onStop: () => void;
  streaming: boolean;
  noEnabledEngines: boolean;
  composerInputRef: React.RefObject<ComposerInputHandle | null>;
  addMenu: ReactNode;
  cliMenu: ReactNode;
  permissionMenu: ReactNode;
  effortMenu?: ReactNode;
  supportsImages: boolean;
  onPasteImages: (files: File[]) => void;
  /** Files pasted from the OS clipboard, resolved to absolute paths by the
   *  native clipboard read; absent = no active session, pasted files ignored. */
  onPastePaths?: (paths: string[]) => void;
  /** OS files dropped on the composer (desktop: absolute paths). Absent =
   *  no active session: drops stay ignored. */
  onDropPaths?: (paths: string[]) => void;
  /** Web-bridge drop: image File blobs only (browsers expose no path). */
  onDropFiles?: (files: File[]) => void;
  sessionUsage: unknown;
  contextMax: number;
  branch: string | undefined;
  branches: BranchInfo[] | undefined;
  onBranchSelect: (name: string) => void;
  branchRepoName: string | undefined;
  onBranchCreate: (name: string) => void;
}) {
  const wideLayout = useChatStore((s) => s.wideLayout);
  // While the CLI waits on an AskUserQuestion the panel takes the composer's
  // place — it covers the input box instead of floating beside it.
  const pendingQuestion = usePendingQuestion();
  // A plan revision awaiting the user's decision takes the same slot; the
  // backend serializes native waiting points, so at most one is pending.
  const pendingPlan = usePendingPlanReview();

  const singleUse = useSingleUse(active ? sessionKey(active.engine, active.sessionId, active.workspacePath) : "");

  const { t } = useTranslation();
  // OS file drop target: the whole footer column (composer + status bar).
  // What is dropped is attached and cited at the caret.
  const { dropRef, isDragOver } = useComposerFileDrop({
    disabled: !onDropPaths,
    onDropPaths,
    onDropFiles,
  });

  /** Esc closes the `/btw` panel before the composer reads it as Stop; an
   *  open picker (`/`, `@`) still comes first. */
  const closePanelOnEscape = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing || !active) return;
    const key = sessionKey(active.engine, active.sessionId, active.workspacePath);
    if (!useSideQuestions.getState().byKey[key]?.open || event.currentTarget.querySelector("[role=listbox]")) return;
    event.preventDefault();
    event.stopPropagation();
    closeSideQuestions(key);
  };

  return (
      <div
        ref={dropRef}
        onKeyDownCapture={closePanelOnEscape}
        className="relative flex w-full flex-col gap-2.5 bg-background-primary-default px-4 pt-2.5 pb-2"
      >
        {isDragOver && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-border-focus-ring bg-background-primary-default/85">
            <span className="text-body-medium text-text-secondary">
              {t("chat.dropFilesHint")}
            </span>
          </div>
        )}
        <ErrorBanner message={imageError} onDismiss={onDismissImageError} />
        <ErrorBanner message={branchError} onDismiss={onDismissBranchError} />
        <div className={centerColumnClass(wideLayout)}>
          <SideQuestionPanel session={active} />
          <ClearedNotice session={active} />
          <div data-composer-tray data-single-use={singleUse || undefined} className="k-tray">
            {/* The strip opens its panels as wide as the tray. */}
            <div className="relative flex h-9 items-center px-1.5 pb-1 empty:hidden">
              <ActiveRunStatus active={active} />
              <QueueSummary count={queue.length} onClear={onClearQueued} onResume={onResumeQueue} />
            </div>
            <MessageQueue
              queue={queue}
              onRemove={onRemoveQueued}
              onEdit={onEditQueued}
              onRewrite={onRewriteQueued}
              onMove={onMoveQueued}
              onSendNow={onSendQueuedNow}
              needsOwnTurn={(item) => compactRequest(item.text, item.images, active?.workspacePath ?? null) !== null}
              steerKeys={streaming && active && canSteer(active.engine) ? STEER_KEYS : undefined}
            />
            {pendingPlan ? (
              <PlanReviewDock />
            ) : pendingQuestion ? (
              <QuestionDock onStop={onStop} />
            ) : (
              <FooterComposer
                active={active}
                draft={draft}
                onDraftChange={onDraftChange}
                onSubmit={onSubmit}
                sendShortcut={sendShortcut}
                onStop={onStop}
                streaming={streaming}
                noEnabledEngines={noEnabledEngines}
                references={references}
                texts={texts}
                previews={previews}
                onChangeText={onChangeText}
                onRemoveAttachment={onRemoveAttachment}
                model={model}
                official={!provider || provider.startsWith("__local")}
                onPasteText={onPasteText}
                composerInputRef={composerInputRef}
                addMenu={addMenu}
                cliMenu={cliMenu}
                supportsImages={supportsImages}
                onPasteImages={onPasteImages}
                onPastePaths={onPastePaths}
              />
            )}
            <FooterStatusBar
              active={active}
              streaming={streaming}
              model={model}
              provider={provider}
              // A question or a plan has its own answer to give first.
              permissionMenu={pendingPlan || pendingQuestion ? undefined : permissionMenu}
              effortMenu={pendingPlan || pendingQuestion ? undefined : effortMenu}
              sessionUsage={sessionUsage}
              contextMax={contextMax}
              branch={branch}
              branches={branches}
              branchRepoName={branchRepoName}
              onBranchSelect={onBranchSelect}
              onBranchCreate={onBranchCreate}
            />
          </div>
        </div>
      </div>
  );
}
