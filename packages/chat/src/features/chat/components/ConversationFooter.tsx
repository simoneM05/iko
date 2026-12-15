import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Composer,
  StatusBar,
  type ComposerInputHandle,
} from "../../../components/application/ai-chat/ai-chat-composer";
import { MessageQueue } from "../../../components/application/ai-chat/message-queue";
import type { ContextSegment } from "../../../components/application/agent-limits/agent-limits-card";
import type { BranchInfo, Workspace } from "@thock/ipc";
import type { ActiveSession, QueuedMessage, QueueMoveDirection } from "../store";
import { useChatStore } from "../store";
import { ImageLightbox } from "@thock/ui/components/base/image-lightbox";
import { imageMetaText } from "@thock/ui/utils/image-meta";
import type { AttachmentPreview } from "./use-composer-images";
import { RunStatusStrip } from "./RunStatusStrip";
import { QuestionDock, usePendingQuestion } from "./QuestionDock";
import { PlanReviewDock, usePendingPlanReview } from "./PlanReviewDock";
import { ErrorBanner } from "./ErrorBanner";
import { sessionKey } from "../store";
import { centerColumnClass } from "../chat-column";
import { USAGE_PART_LABEL_KEYS, usageBreakdown } from "./usage-breakdown";
import { useComposerFileDrop } from "./use-composer-file-drop";
import {
  hasPendingUserInput,
  setAutoCompactEnabled,
  setAutoCompactThreshold,
  shouldAutoCompact,
  shouldResumeAfterAutoCompact,
  useAutoCompactSettings,
} from "../auto-compact-context";

/** Path → trailing name (folder or file) for status-bar and chip labels.
 *  Both separators: workspace/attachment paths are native — backslashes on
 *  Windows — matching fileName in features/files/store. */
function baseName(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, "");
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return idx < 0 ? trimmed : trimmed.slice(idx + 1);
}

/** Composer attachment chip lightbox target: preview URL + display name. */
type ZoomImage = { src: string; name: string } | null;


/** One attachment chip: thumbnail + name button zooms the preview, × removes. */
function AttachmentChip({
  path,
  preview,
  onRemove,
  onZoom,
}: {
  path: string;
  preview: AttachmentPreview | undefined;
  onRemove: (path: string) => void;
  onZoom: (zoom: NonNullable<ZoomImage>) => void;
}) {
  const { t } = useTranslation();
  const name = preview?.name ?? baseName(path);
  const meta = preview ? imageMetaText(preview) : "";
  return (
    <span
      className="inline-flex items-center rounded-full bg-background-tertiary-default text-caption-1-medium text-text-secondary"
    >
      <PlainButton
        onClick={() =>
          preview && onZoom({ src: preview.url, name: preview.name })
        }
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-l-full py-0.5 pl-0.5"
        aria-label={name}
      >
        {preview && (
          <img
            src={preview.url}
            alt=""
            className="size-6 shrink-0 rounded-full object-cover"
          />
        )}
        <span className="max-w-48 truncate">{name}</span>
        {meta && (
          <span className="shrink-0 whitespace-nowrap text-text-tertiary">
            {meta}
          </span>
        )}
      </PlainButton>
      <PlainButton
        aria-label={t("common.close")}
        onClick={() => onRemove(path)}
        className="cursor-pointer rounded-r-full py-0.5 pr-2 pl-1 hover:text-text-primary"
      >
        ×
      </PlainButton>
    </span>
  );
}

/** Attachment chip row above the composer; hidden with no attachments. */
function AttachmentChips({
  images,
  previews,
  onRemoveImage,
  onZoomImage,
}: {
  images: string[];
  previews: Record<string, AttachmentPreview>;
  onRemoveImage: (path: string) => void;
  onZoomImage: (zoom: NonNullable<ZoomImage>) => void;
}) {
  const wide = useChatStore((s) => s.wideLayout);
  if (images.length === 0) return null;
  return (
    <div className={centerColumnClass(wide)}>
      <div className="flex flex-wrap gap-1.5">
        {images.map((path) => (
          <AttachmentChip
            key={path}
            path={path}
            preview={previews[path]}
            onRemove={onRemoveImage}
            onZoom={onZoomImage}
          />
        ))}
      </div>
    </div>
  );
}

/** Active session's run status; renders idle placeholders with no session. */
function ActiveRunStatus({ active }: { active: ActiveSession | null }) {
  const wide = useChatStore((s) => s.wideLayout);
  return (
    <div className={centerColumnClass(wide)}>
      <RunStatusStrip
        sessionKey={active ? sessionKey(active.engine, active.sessionId, active.workspacePath) : ""}
        engine={active?.engine ?? ""}
        workspacePath={active?.workspacePath ?? ""}
      />
    </div>
  );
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
  images,
  composerInputRef,
  addMenu,
  cliMenu,
  permissionMenu,
  supportsImages,
  onPasteImages,
  onPastePaths,
}: {
  active: ActiveSession | null;
  draft: string;
  onDraftChange: (value: string) => void;
  onSubmit: (value: string) => void;
  sendShortcut: string;
  onStop: () => void;
  streaming: boolean;
  noEnabledEngines: boolean;
  images: string[];
  composerInputRef: React.RefObject<ComposerInputHandle | null>;
  addMenu: ReactNode;
  cliMenu: ReactNode;
  permissionMenu: ReactNode;
  supportsImages: boolean;
  onPasteImages: (files: File[]) => void;
  onPastePaths?: (paths: string[]) => void;
}) {
  const wide = useChatStore((s) => s.wideLayout);
  const { t } = useTranslation();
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
    <Composer
      className={centerColumnClass(wide)}
      value={draft}
      onValueChange={onDraftChange}
      onSubmit={onSubmit}
      sendShortcut={sendShortcut === "cmdEnter" ? "cmdEnter" : "enter"}
      onStop={onStop}
      streaming={streaming}
      disabled={!active || noEnabledEngines || (!draft.trim() && images.length === 0)}
      disabledReason={blockedReason}
      placeholder={blockedPlaceholder}
      inputRef={composerInputRef}
      addMenu={addMenu}
      cliMenu={cliMenu}
      permissionMenu={permissionMenu}
      onPasteImages={supportsImages ? onPasteImages : undefined}
      onPastePaths={onPastePaths}
      workspacePath={active?.workspacePath}
      engine={active?.engine}
    />
  );
}

/** Branch/folder/usage status bar under the composer. The quick-switch
 * folder chip mirrors the sidebar: archived workspaces stay hidden until
 * unarchived. */
function FooterStatusBar({
  active,
  streaming,
  workspaces,
  sessionUsage,
  contextMax,
  branch,
  branches,
  branchRepoName,
  onBranchSelect,
  startNewChat,
}: {
  active: ActiveSession | null;
  streaming: boolean;
  workspaces: Workspace[];
  sessionUsage: unknown;
  contextMax: number;
  branch: string | undefined;
  branches: BranchInfo[] | undefined;
  branchRepoName: string | undefined;
  onBranchSelect: (name: string) => void;
  startNewChat: (workspacePath: string) => void;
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
  const archivedWorkspaces = useChatStore((s) => s.archivedWorkspaces);
  const workspaceAliases = useChatStore((s) => s.workspaceAliases);
  const compactContext = useChatStore((s) => s.compactContext);
  const refreshSessionUsage = useChatStore((s) => s.refreshSessionUsage);
  const wide = useChatStore((s) => s.wideLayout);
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
  const autoCompactLatch = useRef<{
    sessionKey: string;
    attemptedAtPct: number | null;
  }>({ sessionKey: "", attemptedAtPct: null });

  /** Hand the task back after a threshold compaction: the point of
   *  auto-compact is not having to type "continue" by hand. Manual clicks stay
   *  the user's own move, and a failed compaction / pressed stop / queued
   *  message / parked dialog all mean someone else owns what happens next
   *  (see shouldResumeAfterAutoCompact). */
  const resumeAfterAutoCompact = useCallback(
    (key: string) => {
      const state = useChatStore.getState();
      const session = state.bySession[key];
      // No active fallback: a closed tab means there is nothing to resume
      // into, and the fallback would send the nudge to a different session.
      const tab = state.openTabs.find(
        (t) => sessionKey(t.engine, t.sessionId, t.workspacePath) === key,
      );
      const shouldResume = shouldResumeAfterAutoCompact({
        trigger: "threshold",
        // A send clears the error up front, so anything set here came from
        // this very compaction attempt.
        errorAfter: session?.error ?? null,
        interrupted: session?.interrupted === true,
        streaming: session?.streaming === true,
        queued: session?.queue.length ?? 0,
        parked: hasPendingUserInput(session?.messages ?? []),
        sessionId: tab?.sessionId ?? null,
      });
      if (!shouldResume || !tab) return;
      void state
        .send(
          t("chat.autoCompactResume"),
          [],
          {},
          {
            engine: tab.engine,
            sessionId: tab.sessionId,
            workspacePath: tab.workspacePath,
          },
        )
        .catch(() => {});
    },
    [t],
  );

  const compactSession = useCallback(
    async (trigger: "manual" | "threshold") => {
      const key = sessionKeyValue;
      if (!key || streaming || compacting) return;
      setCompactingKeys((prev) => new Set(prev).add(key));
      try {
        await compactContext(key, { trigger });
        if (trigger === "threshold") {
          resumeAfterAutoCompact(key);
        }
      } finally {
        setCompactingKeys((prev) => {
          if (!prev.has(key)) return prev;
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    },
    [compactContext, compacting, resumeAfterAutoCompact, sessionKeyValue, streaming],
  );

  const handleCompact = useCallback(() => {
    if (usage?.pct !== undefined && usage.pct >= autoCompact.threshold) {
      autoCompactLatch.current = {
        sessionKey: sessionKeyValue,
        attemptedAtPct: usage.pct,
      };
    }
    void compactSession("manual").catch(() => {});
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
        enabled: autoCompact.enabled,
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
    autoCompact.enabled,
    autoCompact.threshold,
    compactSession,
    compacting,
    sessionKeyValue,
    streaming,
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

  const visibleWorkspaces = useMemo(
    () => {
      const archivedIds = new Set(archivedWorkspaces);
      return workspaces.filter((w) => !archivedIds.has(w.id));
    },
    [workspaces, archivedWorkspaces],
  );
  const statusFolders = useMemo(
    () =>
      visibleWorkspaces.map((w) => {
        const alias = workspaceAliases[w.id]?.trim();
        return alias || baseName(w.path);
      }),
    [visibleWorkspaces, workspaceAliases],
  );
  const handleFolderSelect = useCallback(
    (index: number) => {
      // Positional, not name-based: statusFolders is aligned with
      // visibleWorkspaces, and duplicate aliases/basenames would all match
      // the first entry under string equality.
      const target = visibleWorkspaces[index];
      if (target) startNewChat(target.path);
    },
    [visibleWorkspaces, startNewChat],
  );

  return (
    <div className={centerColumnClass(wide)}>
      <StatusBar
        branch={branch}
        branches={branches}
        branchRepoName={branchRepoName}
        onBranchSelect={onBranchSelect}
        folders={statusFolders}
        selectedFolder={
          active
            ? (() => {
                const workspace = workspaces.find((w) => w.path === active.workspacePath);
                const alias = workspace ? workspaceAliases[workspace.id]?.trim() : "";
                return alias || baseName(active.workspacePath);
              })()
            : undefined
        }
        onFolderSelect={handleFolderSelect}
        usagePct={usage?.pct}
        contextMax={contextMax}
        contextSegments={contextSegments}
        onCompactContext={handleCompact}
        onRefreshUsage={handleRefresh}
        compacting={compacting}
        refreshing={refreshing}
        canCompact={Boolean(active) && !streaming && !compacting}
        autoCompact={autoCompact}
        autoCompactDisabled={!sessionKeyValue}
        onAutoCompactEnabledChange={(enabled) => setAutoCompactEnabled(sessionKeyValue, enabled)}
        onAutoCompactThresholdChange={(threshold) => setAutoCompactThreshold(sessionKeyValue, threshold)}
        engine={active?.engine}
        sessionId={active?.sessionId}
      />
    </div>
  );
}

/** Attachment preview lightbox; hidden until a chip is clicked. */
function AttachmentLightbox({
  zoom,
  onClose,
}: {
  zoom: ZoomImage;
  onClose: () => void;
}) {
  if (!zoom) return null;
  return <ImageLightbox src={zoom.src} name={zoom.name} onClose={onClose} />;
}

/** Bottom column of the conversation: the message queue, error banners,
 * attachment chips, the composer, and the branch/folder/usage status bar. */
export function ConversationFooter({
  active,
  workspaces,
  queue,
  onRemoveQueued,
  onMoveQueued,
  onSendQueuedNow,
  onClearQueued,
  imageError,
  branchError,
  onDismissImageError,
  onDismissBranchError,
  images,
  previews,
  onRemoveImage,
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
  startNewChat,
}: {
  active: ActiveSession | null;
  workspaces: Workspace[];
  queue: QueuedMessage[];
  onRemoveQueued: (id: string) => void;
  onMoveQueued: (id: string, direction: QueueMoveDirection) => void;
  onSendQueuedNow: (id: string) => void;
  onClearQueued?: () => void;
  imageError: string | null;
  branchError: string | null;
  onDismissImageError: () => void;
  onDismissBranchError: () => void;
  images: string[];
  previews: Record<string, AttachmentPreview>;
  onRemoveImage: (path: string) => void;
  draft: string;
  onDraftChange: (value: string) => void;
  onSubmit: (value: string) => void;
  sendShortcut: string;
  onStop: () => void;
  streaming: boolean;
  noEnabledEngines: boolean;
  composerInputRef: React.RefObject<ComposerInputHandle | null>;
  addMenu: ReactNode;
  cliMenu: ReactNode;
  permissionMenu: ReactNode;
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
  startNewChat: (workspacePath: string) => void;
}) {
  /** Composer attachment chip lightbox: preview URL + display name. */
  const [zoomImage, setZoomImage] = useState<ZoomImage>(null);
  // Wide layout: the queue follows the same track as the composer below it.
  const wideLayout = useChatStore((s) => s.wideLayout);
  // While the CLI waits on an AskUserQuestion the panel takes the composer's
  // place — it covers the input box instead of floating beside it.
  const pendingQuestion = usePendingQuestion();
  // A plan revision awaiting the user's decision takes the same slot; the
  // backend serializes native waiting points, so at most one is pending.
  const pendingPlan = usePendingPlanReview();

  const { t } = useTranslation();
  // OS file drop target: the whole footer column (chips + composer + status
  // bar). Images become attachments, other files @mentions at the caret.
  const { dropRef, isDragOver } = useComposerFileDrop({
    disabled: !onDropPaths,
    onDropPaths,
    onDropFiles,
  });

  return (
    <>
      <div
        ref={dropRef}
        className="relative flex w-full flex-col gap-2.5 bg-background-primary-default px-4 pt-2.5 pb-2"
      >
        {isDragOver && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-border-focus-ring bg-background-primary-default/85">
            <span className="text-body-medium text-text-secondary">
              {t("chat.dropFilesHint")}
            </span>
          </div>
        )}
        <MessageQueue queue={queue} onRemove={onRemoveQueued} onMove={onMoveQueued} onSendNow={onSendQueuedNow} onClear={onClearQueued} className={centerColumnClass(wideLayout)} />
        <ErrorBanner message={imageError} onDismiss={onDismissImageError} />
        <ErrorBanner message={branchError} onDismiss={onDismissBranchError} />
        <AttachmentChips
          images={images}
          previews={previews}
          onRemoveImage={onRemoveImage}
          onZoomImage={setZoomImage}
        />
        <ActiveRunStatus active={active} />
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
            images={images}
            composerInputRef={composerInputRef}
            addMenu={addMenu}
            cliMenu={cliMenu}
            permissionMenu={permissionMenu}
            supportsImages={supportsImages}
            onPasteImages={onPasteImages}
            onPastePaths={onPastePaths}
          />
        )}
        <FooterStatusBar
          active={active}
          streaming={streaming}
          workspaces={workspaces}
          sessionUsage={sessionUsage}
          contextMax={contextMax}
          branch={branch}
          branches={branches}
          branchRepoName={branchRepoName}
          onBranchSelect={onBranchSelect}
          startNewChat={startNewChat}
        />

      </div>
      <AttachmentLightbox zoom={zoomImage} onClose={() => setZoomImage(null)} />
    </>
  );
}
