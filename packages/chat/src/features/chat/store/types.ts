import type { OmpServiceTier } from "@thock/ipc/omp-service-tier";
import type {
  EngineInfo,
  PlanReview,
  PlanReviewDecision,
  SessionMeta,
  Workspace,
  WorkspaceGroup,
} from "@thock/ipc";
import type { EffortLevel } from "../../../components/application/ai-chat/cli-menu";
import type { ComposerPermission } from "../../../components/application/ai-chat/permission-menu";
import type { ActiveSession } from "./persistence";
import type {
  ComposerAttachmentMoves,
  ComposerAttachments,
  ComposerAttachmentsByKey,
} from "./attachments";
import type { Delivery } from "../handoff/message-chat";
import type { SendWhileRunning, SessionState } from "./stream";

/** Result of a plan-decision submit. `applied`/`conflict` come from the
 *  backend CAS (the returned record already replaced the local card);
 *  `error` keeps the card pending — a failure is never shown as approval. */
export type PlanReviewRespondResult =
  | { kind: "applied"; record: PlanReview }
  | { kind: "conflict"; record: PlanReview }
  | { kind: "error"; error: string };

/** Per-send options carried from the composer to the spawn request. */
export interface SendOptions {
  /** A `/compact` intercepted by thock itself (footer button or built-in app command): OMP switches to the native
   *  compact RPC command. A user-defined directory command with the same name lacks this flag and is still sent
   *  to the CLI as a normal prompt. */
  nativeCompact?: boolean;
  /** Internal: host capabilities (plugin session-run bridge) use it to get the
   *  runId / native sessionId after a successful spawn, to report the turn back to the caller. Chat sends don't pass it. */
  /** Internal: told once whether the message reached the engine. */
  onOutcome?: (error: string | null) => void;
  onStarted?: (info: { runId: string; sessionId: string | null }) => void;
}

export interface ChatStore {
  workspaces: Workspace[];
  sessions: SessionMeta[];
  /** Persisted archive identities mirrored from the backend. Engine events
   * consult this map so a late event cannot reinsert an archived row. */
  archivedSessionKeys: Record<string, true>;
  engines: EngineInfo[];
  active: ActiveSession | null;
  /** Open conversation tabs, in display order. Persisted in localStorage. */
  openTabs: ActiveSession[];
  activeEngine: string;
  /** Composer permission mode ("auto" | "manual" | "acceptEdits" | "plan" | "dontAsk" | "bypass"),
   * persisted in localStorage; engines resolve unsupported modes to their
   * first supported one at send time (and the picker greys them out). */
  permission: ComposerPermission;
  /** Per-engine reasoning effort ("low" | … | "ultra"), persisted in app settings. */
  efforts: Record<string, EffortLevel>;
  ompServiceTier: OmpServiceTier;
  /** Codex Fast override; null preserves ~/.codex. */
  codexServiceTier: OmpServiceTier;
  /** Per-engine model override ("" = CLI/provider default), persisted in app settings. */
  models: Record<string, string>;
  /** Per-engine default channel (settings `current`). New chats and sessions
   *  that never recorded one fall back to this; spawn injects env, never
   *  writes the CLI's own config file. */
  providers: Record<string, string>;
  /** Max sessions listed per workspace in the sidebar, persisted in app settings. */
  threadLimit: number;
  /** Sidebar workspace groups, persisted in app settings. The assignment
   *  lives on each workspace (`Workspace.groupId`), same as the legacy app. */
  workspaceGroups: WorkspaceGroup[];
  /** Workspace id -> sidebar display alias, persisted in app settings;
   *  workspaces missing here show their folder name. */
  workspaceAliases: Record<string, string>;
  /** Ids of workspaces hidden into the sidebar's collapsible Archived section,
   *  persisted in app settings; records and sessions stay intact. */
  archivedWorkspaces: string[];
  /** Composer send gesture ("enter" | "cmdEnter"), persisted in app settings. */
  sendShortcut: string;
  /** Thinking-process row behavior once its thinking settles: true = auto-fold
   *  (default), false = stay expanded until the user folds it. Persisted in
   *  app settings. */
  thinkingAutoCollapse: boolean;
  /** Wide canvas: true = the chat content column fills its pane instead of the
   *  centered track (750px / 48rem by default). Persisted in app settings. */
  wideLayout: boolean;
  bySession: Record<string, SessionState>;
  /** Open plan approvals survive eviction from the closed-tab history cache. */
  pendingPlanReviewsByKey: Record<string, readonly PlanReview[]>;
  /** Flat sessionKey -> streaming map, written only when a flag flips. The
   * tab strip and sidebar select this instead of scanning bySession on every
   * store write (streaming deltas would otherwise re-render them per frame). */
  streamingByKey: Record<string, true>;
  /** Flat sessionKey -> retrying flag, written only on retry start/stop.
   * Keeps the sidebar out of the per-token bySession update path. */
  retryingByKey: Record<string, true>;
  /** Flat sessionKey -> fork-in-flight marker (source session), written only when a fork starts/ends.
   *  A fork is a single "persisted on click" IPC: a double click makes both calls create a branch, and the user gets two
   *  identical-looking sessions. The entry point is greyed out as "in progress" from this. Only covers this window; concurrency across clients is
   *  serialized by the backend (`fork_session_blocking`). */
  forkingByKey: Record<string, true>;
  /** Sessions with activity the user has not opened yet (sidebar green dot),
   * keyed `${engine}/${sessionId}` like the sidebar thread id. In-memory only. */
  unseen: Record<string, boolean>;
  drafts: Record<string, string>;
  /** Pending image attachments per session key. Keyed like `drafts` because a
   * single ChatConversation instance serves every session the tab strip and
   * the split panes show: attachments belong to the conversation, not to the
   * component. In-memory only (pasted-image files are swept at startup). */
  composerAttachments: ComposerAttachmentsByKey;
  /** Recent key changes of conversations (pending → native id, engine
   * retarget, no-tab composer → first chat): a picture still being saved
   * when its tab changed key lands on the new key, not the old one. */
  composerAttachmentMoves: ComposerAttachmentMoves;
  /** File-tree "+" click asking the active composer to insert an @path
   * mention; nonce re-fires for the same path. */
  pendingMention: { path: string; nonce: number } | null;
  /** Last failed store action (add/remove workspace, delete/pin/rename
   * session); surfaced as a dismissable banner in ChatPage. */
  actionError: string | null;
  initialized: boolean;

  init: () => Promise<void>;
  refreshSessions: () => Promise<void>;
  /** Re-read engines + sessions after CLI config changes (enable switch,
   * channel edits): refreshes the picker's enabled set and re-filters the
   * history list, migrating the engine pref off a disabled CLI. */
  refreshEngines: () => Promise<void>;
  refreshWorkspaces: () => Promise<void>;
  /** Register workspaces (one or many directories through the same entry point; the sidebar's "Add workspace" supports multi-select):
   *  returns the paths actually registered (failure reasons only go to actionError) - with zero workspaces,
   *  "New chat" takes the first successful directory from it and opens a pending session (see use-chat-sidebar's
   *  handleAddWorkspace). */
  addWorkspaces: (paths: string[]) => Promise<string[]>;
  reorderWorkspaces: (ids: string[]) => Promise<void>;
  setWorkspacePinned: (id: string, pinned: boolean) => Promise<void>;
  /** Icon name from project-icons (null = default folder). */
  setWorkspaceIcon: (id: string, icon: string | null) => Promise<void>;
  removeWorkspace: (id: string) => Promise<void>;
  /** A chat on screen was opened while its turn ran, so without what came
   *  before: read it now. Nothing to do when it is there. */
  readMissedPast: (engine: string, sessionId: string, workspacePath: string) => Promise<void>;
  selectSession: (
    engine: string,
    sessionId: string,
    workspacePath: string,
  ) => Promise<void>;
  /** Re-read one native transcript without changing the active tab or composer. */
  reloadSession: (session: SessionMeta) => Promise<void>;
  /** Session fork: use a past message as the fork point and open a new session tab that inherits the context.
   *  The backend **persists on click** (writes the inherited prefix transcript and registers the new session), so the returned tab
   *  can read history right away. Omitting `anchor` forks from the end of the source session (a full turn boundary). */
  forkSession: (
    engine: string,
    sessionId: string,
    workspacePath: string,
    anchor?: { userTextSha256: string; seqHint?: number; tailOccurrence?: number } | null,
    /** `beforeOpen` runs right before the copy becomes the active tab. `quiet`: the caller has
     *  something else to do when there is no copy, so a failure is not said. */
    how?: { beforeOpen?: () => void; quiet?: boolean },
  ) => Promise<ActiveSession | null>;
  closeTab: (
    engine: string,
    sessionId: string | null,
    workspacePath: string,
  ) => void;
  /** Activate an already-open tab without changing the tab list. */
  focusTab: (
    engine: string,
    sessionId: string | null,
    workspacePath: string,
  ) => void;
  /** Put `to` in the place of an open tab: same position, no neighbour shown
   *  in between. `from` closes like any tab. */
  replaceTab: (from: ActiveSession, to: ActiveSession) => void;
  /** Move an open tab to a new position (drag-reorder in the tab strip). */
  moveTab: (
    engine: string,
    sessionId: string | null,
    workspacePath: string,
    toIndex: number,
  ) => void;
  workspaceDefaultEngines: Record<string, string>;
  unavailableNewChat: { workspacePath: string; engine: string; onOpened?: () => void } | null;
  dismissUnavailableNewChat: () => void;
  setWorkspaceDefaultEngine: (workspaceId: string, engine: string) => Promise<void>;
  startNewChat: (workspacePath: string, engineOverride?: string, onOpened?: () => void) => void;
  setActiveEngine: (engine: string) => void;
  setPermission: (permission: ComposerPermission) => void;
  setEffort: (engine: string, effort: EffortLevel) => Promise<void>;
  setOmpServiceTier: (tier: OmpServiceTier) => Promise<void>;
  setCodexServiceTier: (tier: OmpServiceTier) => Promise<void>;
  setModel: (engine: string, model: string) => Promise<void>;
  /** Session-scoped channel. An existing conversation keeps the pick; only a
   *  pending new-chat tab also updates the engine default for the next chat. */
  setProvider: (engine: string, providerId: string) => Promise<void>;
  /** Pin several engines' models at once (startup defaulting); one settings
   * write instead of one per engine. */
  /** persist=false keeps the update session-scoped (remote-catalog resets
   *  must not rewrite the persisted default for local workspaces). */
  pinModels: (updates: Record<string, string>, persist?: boolean) => Promise<void>;
  setThreadLimit: (limit: number) => void;
  /** Create a named sidebar group; throws on empty/duplicate names. */
  createWorkspaceGroup: (name: string) => Promise<WorkspaceGroup | null>;
  /** Rename a group; throws on empty/duplicate names. */
  renameWorkspaceGroup: (id: string, name: string) => Promise<boolean>;
  /** Persist a new sidebar group order (ids in display order). */
  reorderWorkspaceGroups: (orderedIds: string[]) => Promise<void>;
  /** Delete a group; its workspaces fall back to ungrouped. */
  deleteWorkspaceGroup: (id: string) => Promise<void>;
  /** Put a workspace into a group (null = ungrouped). */
  assignWorkspaceGroup: (
    workspaceId: string,
    groupId: string | null,
  ) => Promise<void>;
  /** Set (or clear, null/empty/name-equal) the sidebar alias of a workspace. */
  setWorkspaceAlias: (
    workspaceId: string,
    alias: string | null,
  ) => Promise<void>;
  /** Move a workspace into / out of the sidebar's archived section. */
  setWorkspaceArchived: (
    workspaceId: string,
    archived: boolean,
  ) => Promise<void>;
  setSendShortcut: (shortcut: string) => void;
  setThinkingAutoCollapse: (autoCollapse: boolean) => void;
  /** Wide canvas (Settings → General → Appearance), persisted in app settings. */
  setWideLayout: (wide: boolean) => void;
  setDraft: (key: string, text: string) => void;
  /** Adds text to the active conversation's draft, after what is already
   *  written; text already there is not added twice. */
  addToDraft: (text: string) => void;
  /** Replace one session's pending image attachments (null = clear). */
  setComposerAttachments: (
    key: string,
    next: ComposerAttachments | null,
  ) => void;
  /** Ask the active composer to insert an @path mention at the caret. */
  requestMention: (path: string) => void;
  clearPendingMention: () => void;
  dismissActionError: () => void;
  /** Clear a session's turn/load error banner. */
  dismissSessionError: (key: string) => void;
  /** Say in the chat why something asked for did not happen. */
  showSessionError: (key: string, error: string) => void;
  loadEarlier: (key?: string) => Promise<void>;
  /** Refresh hidden delegation status deliveries from the latest history page. */
  refreshSubagentStatus: (key: string) => Promise<void>;
  /** Cancel retries and discard an in-flight subagent-status result. */
  cancelSubagentStatusRefresh: (key: string) => void;
  /** Send. Without `target` it goes to the active session; when split each pane passes its own session. */
  send: (
    prompt: string,
    images: string[],
    options?: SendOptions,
    target?: ActiveSession | null,
  ) => Promise<void>;
  /** Answer a permission-denial grant card: persist the directory grant
   * (accept) or mark the card declined. */
  respondToGrant: (key: string, seq: number, accept: boolean) => Promise<void>;
  /** Answer a pending AskUserQuestion card: send the picked labels (null =
   * skipped) to the parked CLI process via the control protocol. */
  respondToQuestion: (
    key: string,
    seq: number,
    answers: Record<string, string | string[]> | null,
  ) => Promise<void>;
  /** Submit a plan decision: optimistic `submitting`, then the backend CAS
   *  decides applied/conflict (expectedRevision stale = conflict, never a
   *  duplicate execution). Errors keep the revision open for a retry. */
  respondToPlanReview: (
    key: string,
    planId: string,
    expectedRevision: number,
    decision: PlanReviewDecision,
    feedback?: string,
  ) => Promise<PlanReviewRespondResult>;
  /** Reopen the approval dock for a deferred plan (its timeline card's
   *  "Resume review"), or clear the marker (null) once a decision lands. */
  resumePlanReview: (key: string, resume: string | null) => void;
  /** Re-send the session's last user message (grant card's one-click retry
   * after a directory grant takes effect on the next launch). */
  resendLastUser: (key: string) => Promise<void>;
  /** Enqueue a message while a turn streams (default: the active session). */
  queueMessage: (
    text: string,
    images: string[],
    target?: ActiveSession | null,
    /** Hold it until then, while the app stays open. */
    sendAt?: number,
    /** Default: what the settings say. */
    how?: SendWhileRunning,
  ) => void;
  /** Give a chat the message another chat's agent wrote (`message-chat.ts`),
   *  without showing it: at once when it is still, else in its queue. */
  sendFromChat: (target: ActiveSession, text: string, hop: number, overStop: boolean) => Promise<Delivery>;
  /** Drop a queued message (default: the active session). */
  removeQueued: (id: string, key?: string) => void;
  /** Put a queued message at a place of the queue: 0 is the next to leave. */
  moveQueued: (id: string, index: number, key?: string) => void;
  /** Hold a queued message while the user changes it, with what is written so
   *  far; null when they give up. It is looked for in every conversation: a
   *  new one may get its id meanwhile. */
  editQueued: (id: string, draft: string | null) => void;
  /** The changed message, back in its place; empty, it leaves the queue. */
  rewriteQueued: (id: string, text: string) => void;
  /** Send one queued message now: it takes the head of the queue, and a
   *  running turn is stopped so the send is not left behind it. */
  sendQueuedNow: (id: string, key?: string) => Promise<void>;
  /** Hand a waiting message (default: the next one) to the turn that runs,
   *  without stopping it. False when that engine cannot take one. */
  steerQueued: (id?: string, key?: string) => Promise<boolean>;
  /** Let the queue parked by a stop leave again, in its order. */
  resumeQueue: (key?: string) => void;
  /** Drop every queued message from a session (default: the active one). */
  clearQueue: (key?: string) => void;
  /** Stop the running turn (default: the active session). */
  interrupt: (target?: ActiveSession | null, runId?: string) => Promise<void>;
  archiveSession: (session: SessionMeta) => Promise<void>;
  deleteSession: (engine: string, sessionId: string) => Promise<void>;
  /** What the window does once a conversation is archived or deleted: its tab,
   *  draft, attachments and marks go. The list is not read again. */
  forgetArchivedSession: (session: SessionMeta) => void;
  forgetDeletedSession: (engine: string, sessionId: string) => void;
  pinSession: (
    engine: string,
    sessionId: string,
    pinned: boolean,
  ) => Promise<void>;
  renameSession: (
    engine: string,
    sessionId: string,
    title: string,
  ) => Promise<void>;
  /** Send /compact to compress conversation context. `trigger` records who
   *  asked: the composer action/command ("manual") or the per-session
   *  auto-compaction threshold ("threshold"). */
  compactContext: (
    key?: string,
    /** `keep`: what the summary must not lose, in the user's words. */
    options?: { trigger?: "manual" | "threshold"; keep?: string },
  ) => Promise<void>;
  /** Re-fetch the latest token usage from session history for the current session. */
  refreshSessionUsage: (key?: string) => Promise<void>;
}
