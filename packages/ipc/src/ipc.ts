// Transport picks Tauri IPC natively and the web-access WS bridge in browsers.
import type { PreviewTarget } from "./preview-url";
import { invoke, listen } from "./transport";
import type { NativePerformanceDiagnostics } from "./performance-types";
import type { Billing } from "./usage";
import { withGrantRetry } from "./grant";

// Async Tauri commands can start out of call order. Preserve the caller's
// order only where an older write would otherwise overwrite a newer choice.
// Other resources and read commands remain independent.
const persistenceTails = new Map<string, Promise<unknown>>();

function invokePersisted<T>(
  key: string,
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const previous = persistenceTails.get(key) ?? Promise.resolve();
  const result = previous.then(
    () => invoke<T>(command, args),
    () => invoke<T>(command, args),
  );
  // A failed request rejects its own caller, not every later write. Remove
  // the tail once idle so session/plugin keys do not accumulate indefinitely.
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  persistenceTails.set(key, settled);
  void settled.then(() => {
    if (persistenceTails.get(key) === settled) persistenceTails.delete(key);
  });
  return result;
}

// ==================== Shared types (mirror Rust serde camelCase) ====================

/** What can be done to a group of conversations at once. */
export type SessionAction = "delete" | "archive" | "restore";
export interface SessionOutcome {
  engine: string;
  sessionId: string;
  /** Why it was not done; missing = done. */
  error?: string;
}

export interface SessionMeta {
  engine: string;
  sessionId: string;
  workspacePath: string;
  filePath: string;
  fileSize: number;
  fileMtimeMs: number;
  title: string;
  preview: string;
  createdAt: number | null;
  updatedAt: number | null;
  messageCount: number;
  pinned: boolean;
  customTitle: string | null;
  /** Model this app last sent for the session ("provider/model"), absent when
   * it never sent one — see ipc.rememberSessionModel. */
  model?: string | null;
  /** Reasoning effort this app last sent for the session, absent when it never
   *  recorded one — see ipc.rememberSessionEffort. */
  effort?: string | null;
  /** In-app channel this session last ran. Spawn injects that channel's env;
   * native CLI files stay official. Absent until a send remembers one. */
  provider?: string | null;
  /** GitHub issue the conversation is about: the one its first message names. */
  issueUrl?: string | null;
  /** The last GitHub pull request the conversation opened. */
  pullUrl?: string | null;
}

export type TodoStatus = "pending" | "active" | "complete" | "blocked" | "dropped";

export interface TodoItem {
  id?: string | null;
  content: string;
  status: TodoStatus;
  phase?: string | null;
  reason?: string | null;
  detail?: string | null;
}

/** One entry of a todo payload. A patch entry may leave `status` out: the
 *  update did not set one (a TaskUpdate that only renames), so the item
 *  keeps its current status. */
export type TodoPayloadItem = Omit<TodoItem, "status"> & { status?: TodoStatus };

/** Todo-list payload on todo-class tool rows: replace = full snapshot,
 * otherwise a patch matched by id, then content (status "dropped" removes). */
export interface TodosPayload {
  items: TodoPayloadItem[];
  replace: boolean;
}

/** One AskUserQuestion question as the CLI emits it (control protocol). */
export interface QuestionSpec {
  question: string;
  /** Stable protocol field key; older cards use the displayed question. */
  answerKey?: string;
  /** Omitted on legacy cards, where every question requires an answer. */
  required?: boolean;
  header: string;
  multiSelect?: boolean;
  allowOther?: boolean;
  options: { label: string; description?: string; preview?: string }[];
}

export const AGENT_STATUS_ROLE = "__agent_status__";

export interface Message {
  seq: number;
  role: string; // "user" | "assistant" | "tool" | "thinking" | internal tags
  text: string;
  /** Target file of a tool call (read/edit/write/...); renders as a file chip. */
  path?: string | null;
  /** Full tool-call arguments; shown in the expandable tool-call panel. */
  args?: unknown;
  /** Tool execution result/output; shown in the tool panel. */
  result?: unknown;
  /** The engine's id for this tool call, when it reported one. Runtime-only:
   *  a live result patch pairs to its call on this, so parallel calls of one
   *  tool (four `TaskCreate` in a batch) each settle their own row. History
   *  rows do not carry it — the backend pairs results by id while folding. */
  toolCallId?: string;
  todos?: TodosPayload;
  ts: string | null;
  usage?: unknown;
  model?: string | null;
  /** Reasoning effort level ("low" | "medium" | "high" | "xhigh" | "max" | "ultra") */
  effort?: string | null;
  /** Requested vs served model/effort recorded when the turn settled (see
   *  the response check in the tail indicator). Runtime-only: the CLI
   *  transcript does not carry it, so a reloaded session shows no badge. */
  responseCheck?: {
    requested: {
      model: string | null;
      effort: string | null;
      comparisonModel?: string | null;
    };
    served: { model: string | null; effort: string | null };
    reportsServed?: boolean;
  } | null;
  /** Turn duration in milliseconds (measured from prompt send to turn completion) */
  durationMs?: number | null;
  /** What the turn cost, as it ended. Runtime-only: the CLI transcript does
   *  not carry it, so a reloaded session shows no figure per reply. */
  cost?: { billing: Billing; usd: number | null; estimated: boolean; tokens: number };
  /** True while the row belongs to the in-flight stream and may still grow. */
  live?: boolean;
  /** On the row that asked to sum up the chat: why it was not. Runtime-only:
   *  the CLI transcript keeps only the compactions that ended well. */
  notCompacted?: "failed" | "stopped";
  /** Stable callback identity if a live question or grant moved after history was loaded. */
  actionSeq?: number;
  /** Permission-denial card state (role "grant"): the CLI denied a tool call
   * targeting `path`; pending until the user answers the card. `dir` is the
   * directory a grant would cover (grant_scope preview). `toolUseId` is the
   * denied call, which matches a denial's mid-turn and result-line copies.
   * Grant rows are ephemeral UI — they are not part of the CLI's session
   * history. */
  grant?: {
    status: "pending" | "granted" | "declined";
    dir?: string | null;
    toolUseId?: string | null;
  };
  /** AskUserQuestion card state (role "question"): the CLI parked the ask on
   * the control protocol; `pending` until the user picks or skips. `runId`
   * routes the answer to the process, `requestId` to the ask itself. These
   * rows are ephemeral UI — not part of the CLI's session history. */
  question?: {
    requestId: string;
    runId: string;
    toolUseId?: string | null;
    questions: QuestionSpec[];
    /** Approval choices presented through the regular question controls. */
    kind?: "permission";
    /** What each choice of a "permission" means, by label: "allow_once",
     *  "allow_always", "reject_once", "reject_always". */
    kinds?: Record<string, string>;
    permission?: { toolName: string; input?: Record<string, unknown> };
    status: "pending" | "answered" | "dismissed" | "cancelled";
    answers?: Record<string, string | string[]>;
  };
  /** Image attachments: data URLs render directly, absolute paths load via readFile. */
  images?: string[];
}

export interface SessionPage {
  messages: Message[];
  nextBefore: number | null;
  /** Delegation metadata before this page, restored from the session file. */
  subagentHistory: Message[];
  /** Newest usage before this page, present only when no row on the page
   *  carries one (the byte budget can cut a page to a single large row). */
  latestUsage?: unknown;
}

/** Complete native source, or an editable native-record view for database CLIs. */
export interface SessionFileDocument {
  path: string;
  name: string;
  text: string;
  version: string;
}

export interface Workspace {
  id: string;
  path: string;
  name: string;
  lastOpenedAt: number | null;
  sortOrder: number | null;
  pinned?: boolean;
  /** Sidebar group id (workspace group); null = ungrouped. */
  groupId: string | null;
  /** "worktree" = git worktree child under its parent workspace row;
   *  undefined = ordinary workspace. */
  kind?: "worktree";
  /** Parent workspace id; only set when kind="worktree". */
  parentId?: string;
  /** Opaque per-workspace metadata written by host-capability callers;
   *  absent for ordinary directories. */
  meta?: Record<string, unknown>;
}

/** meta.worktree: self-description of a worktree child workspace (branch /
 *  source PR), written by the host at creation and read by the sidebar badge
 *  and the delete flow. */
export interface WorktreeMeta {
  branch: string;
  baseRef?: string;
  prNumber?: number;
  prTitle?: string;
  prUrl?: string;
}

/** Reads meta.worktree with a shape check; null for ordinary workspaces or
 *  foreign/malformed meta (plugin-owned shapes are not our business). */
export function worktreeMetaOf(workspace: Workspace): WorktreeMeta | null {
  const raw = workspace.meta?.worktree;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const branch = (raw as Record<string, unknown>).branch;
  if (typeof branch !== "string" || branch.trim() === "") return null;
  return raw as unknown as WorktreeMeta;
}

export interface WorktreeInfo {
  path: string;
  branch: string | null;
  head: string;
  isMain: boolean;
  locked: boolean;
  lockReason?: string;
  /** git considers the directory missing (the porcelain `prunable` attribute). */
  prunable: boolean;
}

export interface WorktreeCreateArgs {
  repoPath: string;
  parentWorkspaceId: string;
  branch: string;
  worktreePath: string;
  baseRef: string | null;
  prNumber: number | null;
  prTitle: string | null;
  prUrl: string | null;
  existingBranch: boolean;
}

/** Stage event payload of git_worktree_create ("worktree://create-progress"). */
export type WorktreeCreateStage =
  | "validate"
  | "fetch"
  | "add"
  | "register"
  | "done"
  | "failed"
  | "canceled";

export type WorktreeErrorKind =
  | "not_a_repo"
  | "repo_open_failed"
  | "invalid_branch"
  | "branch_not_found"
  | "branch_exists"
  | "branch_checked_out"
  | "dir_exists"
  | "pr_not_found"
  | "fetch_failed"
  | "base_not_found"
  | "add_failed"
  | "register_failed"
  | "sparse_checkout_empty"
  | "invalid_args"
  | "unknown";

export interface WorktreeCreateProgress {
  creationId: string;
  stage: WorktreeCreateStage;
  message?: string;
  errorKind?: WorktreeErrorKind;
  error?: string;
}

export interface WorktreeRemoveResult {
  orphanDirectory: boolean;
  branchDeleted: boolean;
  branchKeptReason?: "checked_out_elsewhere" | "unknown";
}

export interface PrPreview {
  number: number;
  /** "owner/repo" on GitHub. */
  repo: string;
  /** true = gh CLI unavailable/failed; only the PR number could be confirmed. */
  degraded: boolean;
  title?: string;
  author?: string;
  additions?: number;
  deletions?: number;
  state?: string;
  branchConflict: boolean;
  dirConflict: boolean;
}

export interface EngineInfo {
  id: string;
  available: boolean;
  /** False when the user disabled this CLI in settings — hidden from the
   * picker and history lists; running sessions are unaffected. */
  enabled: boolean;
  supportsImages: boolean;
  supportsEffort?: boolean;
  /** Whether the engine can mount the per-bot memory tool. False means the
   *  session still gets MEMORY/USER injected, but the prompt omits the
   *  memory usage instructions (it would instruct a tool that does not exist). */
  supportsMemory?: boolean;
  /** Whether the engine can sum up a chat when asked (`nativeCompact`), and
   *  whether it can be told what to keep. Absent on older backends. */
  supportsCompact?: boolean;
  supportsCompactInstructions?: boolean;
  /** Permission modes the engine honors at spawn ("auto" | "manual" |
   * "acceptEdits" | "plan" | "dontAsk" | "bypass"); the composer picker greys
   * out or hides the rest. */
  permissions: string[];
  /** Whether the engine can honor a per-call tool allowlist. */
  supportsToolConstraints?: boolean;
  /** Plan-approval capability; absent on old backends/records, meaning the existing
   *  behavior other than "unavailable". */
  plan?: PlanApprovalInfo;
}
/** Plan preview and human-approval capability (backend Engine.plan_approval):
 *  typed = the approval pipeline is wired up; legacy = the engine's native plan
 *  entry point (bypasses the pipeline); unavailable = explicit plan requests are
 *  rejected in a controlled way, and the UI must not offer a clickable plan entry. */
export type PlanApprovalInfo =
  | {
      kind: "typed";
      reviewKind: PlanReviewKind;
      evidence: string;
      limitations: string;
    }
  | { kind: "legacy" }
  | { kind: "unavailable"; reason: string };

/** Two native lifecycles: native_request = the native request really pauses
 *  waiting for an answer; next_turn = the client arbitrates after the plan turn
 *  ends, and approval = atomically creating one execution turn. */
export type PlanReviewKind = "native_request" | "next_turn";

export type PlanReviewStatus =
  | "draft"
  | "awaiting_review"
  | "submitting"
  | "approved"
  | "changes_requested"
  | "deferred"
  | "cancelled"
  | "expired"
  | "superseded";

export type PlanExecutionStatus =
  | "not_started"
  | "starting"
  | "running"
  | "completed"
  | "failed"
  | "unknown";

/** Plan review record (the backend is the source of truth; frontend localStorage is not authoritative). */
export interface PlanReview {
  planId: string;
  engine: string;
  sessionId: string;
  workspacePath: string;
  runId: string | null;
  revision: number;
  title: string;
  /** The final Markdown the user sees and copies, identical to the native final text. */
  content: string;
  contentHash: string;
  /** false = draft / uncertain origin: the approve button must stay disabled. */
  complete: boolean;
  reviewKind: PlanReviewKind;
  nativePlanId: string | null;
  /** Snapshot of the execution permission approval will use; approval must not change it. */
  execPermission: string;
  status: PlanReviewStatus;
  execution: PlanExecutionStatus;
  decision?: unknown;
  decisionIntentAt: number | null;
  appliedAt: number | null;
  createdAt: number;
  updatedAt: number;
  supersededBy: number | null;
}

/** A decision submits only planId + expectedRevision + decision + optional
 *  feedback; native RPC methods, paths and approval tokens never leave the backend. */
export type PlanReviewDecision = "approve" | "request_changes" | "defer";

export type PlanRespondOutcome =
  | { outcome: "applied"; review: PlanReview }
  | { outcome: "conflict"; review: PlanReview };

/** One entry of an engine's model catalog (`--list-models` probe). */
export interface EngineModel {
  /** Selector passed to `--model` ("provider/model"). */
  id: string;
  /** Display name when the catalog carries one. */
  name?: string | null;
  /** Secondary line under the name (e.g. "Custom Opus model"). */
  description?: string | null;
  provider: string;
  /** Context window tokens when the catalog reports one. */
  contextWindow?: number | null;
}

/** An engine's model catalog plus how much trust the list deserves. */
export interface EngineCatalog {
  models: EngineModel[];
  /**
   * True when `models` is exactly what the CLI's model flag resolves
   * (config/registry/binary-derived): a stored pick outside it cannot
   * run and should reset to the leading entry. False for relay-probed
   * lists (claude), which may be partial.
   */
  authoritative: boolean;
  /**
   * The CLI has a fuller list, read only when the user opens the model picker
   * (a forced call): asking may use the network, which startup must not do.
   */
  askOnOpen?: boolean;
}

/** Retry cause as the host classified the CLI's own wording
 *  (src-tauri/src/engine/activity.rs `classify_retry`). */
export type RetryCategory =
  | "network"
  | "rate_limit"
  | "overloaded"
  | "server"
  | "auth"
  | "client"
  | "unknown";

export interface RunToolActivity {
  id?: string;
  name: string;
  sinceMs: number;
  detail?: string;
}

export interface RunRetryActivity {
  atMs: number;
  attempt: number;
  max: number;
  status?: number;
  category: RetryCategory;
  message: string;
}

export interface RunActivitySnapshot {
  runId: string;
  engine: string;
  pid?: number;
  startedAtMs: number;
  lastOutputAtMs?: number;
  lastEventAtMs?: number;
  lastEvent?: string;
  responseSinceMs?: number;
  responseHasOutput: boolean;
  block?: "thinking" | "text" | "tool_input" | "other";
  blockSinceMs?: number;
  tools: RunToolActivity[];
  retries: RunRetryActivity[];
  retrying: boolean;
  compactingSinceMs?: number;
  awaitingUser: boolean;
  backgroundTasks: number;
  lastWarn?: string;
  lastWarnAtMs?: number;
  nowMs: number;
}

export interface SendResult {
  runId: string;
  sessionId: string | null;
}

/** Session fork: the result of `fork_session`. When the command returns, the
 *  forked session is **already persisted** (prefix transcript written + `sessions`
 *  row registered), so the frontend just opens `targetSessionId`. */
export interface ForkPlan {
  sourceSessionId: string;
  sourceEngine: string;
  /** New session id assigned to the branch (UUIDv4). */
  targetSessionId: string;
  /** Whether the fork point is at the end of the source (a complete turn boundary). */
  atTip: boolean;
  /** Number of source records the branch keeps (`usize::MAX` = keep the whole file). */
  keepRecords?: number;
  sourceTitle: string;
  /** Workspace of the source session. The branch's `sessions` row is written
   *  **with this one**, so the tab must open with it too: if they differ, the
   *  branch's first turn starts with another workspace as cwd, and since the
   *  engine resolves transcripts by cwd, `--resume` may not find the branch file.
   *  Optional for compatibility with old backends (absent = fall back to the
   *  caller's workspace). */
  workspacePath?: string;
  /** Items that were downgraded while the fork still counts as successful:
   *  `model` / `effort` / `provider`. Absent or empty means everything was
   *  inherited. The backend returns **stable codes**; the frontend builds the
   *  text via i18n. */
  degraded?: string[];
}

export interface ProviderSection {
  providers: Record<string, unknown>;
  current: string | null;
  /** Provider parked when the engine was disabled via the enable switch. */
  disabledFrom?: string | null;
}
/** Result of `fetch_provider_models`: model ids plus the candidate URL that
 *  answered (a derivation of the channel's base URL). */
export interface ProviderModelList {
  models: string[];
  endpoint: string;
}

export interface WorkspaceGroup {
  id: string;
  name: string;
  sortOrder?: number | null;
  /** Legacy "clone copies" folder, preserved on import round-trips. */
  copiesFolder?: string | null;
}

export interface CliConfig {
  claude: ProviderSection;
  kimi: ProviderSection;
  grok: ProviderSection;
  codex: ProviderSection;
  pi: ProviderSection;
  omp: ProviderSection;
  dsh: ProviderSection;
  agy: ProviderSection;
  opencode: ProviderSection;
  qoder: ProviderSection;
  "qoder-cn": ProviderSection;
  minimax: ProviderSection;
  codebuddy: ProviderSection;
  local: ProviderSection;
}

/** How connecting the browsers went: the Claude extension is missing, or the
 *  CLI never made its link (`claude --chrome` was never run). */
export type ClaudeBrowserLink = "ready" | "noExtension" | "noManifest" | "unknown";

/** What an agent may do on a site; to use it is to read it too. */
export type SiteAccess = "read" | "use";

export interface AppSettings {
  /** Modalità: "system" | "light" | "dark". */
  theme: string;
  /** Tema Thock per lo schema scuro ("classico" = aspetto della base). Assente
   *  in risposte di backend vecchi: vale "classico" (features/settings/theme.ts). */
  themeDark?: string;
  /** Tema Thock per lo schema chiaro. */
  themeLight?: string;
  /** Testo delle risposte: "theme" | "sans" | "serif" | "mono". */
  replyFont?: string;
  /** Windows titlebar style: "native" | "mac" (custom-drawn mac-style titlebar).
   *  Windows only; changes need an app restart. macOS always uses the native
   *  traffic lights. */
  titlebar: string;
  /** Linux: build the undecorated window transparent (rounded corners,
   *  translucent frame). Absent (older backend) = on. Turning it on needs a
   *  restart; see features/settings/window-chrome.ts. */
  windowTransparency?: boolean;
  /** Linux: opacity of the translucent frame in percent, 60..100 (backend
   *  clamps). Absent = 84. Applies live. */
  windowOpacity?: number;
  /** Sidebar workspace groups (second-level workspace categories), ordered by sortOrder then name.
   *  The assignment lives on each workspace (`Workspace.groupId`). */
  workspaceGroups: WorkspaceGroup[];
  /** Workspace id -> sidebar display alias; absent = show the folder name. */
  workspaceAliases: Record<string, string>;
  workspaceDefaultEngines?: Record<string, string>;
  /** Ids of workspaces hidden into the sidebar's collapsible Archived section. */
  archivedWorkspaces: string[];
  language: string;
  claudeBin: string | null;
  kimiBin: string | null;
  grokBin: string | null;
  codexBin: string | null;
  piBin: string | null;
  ompBin: string | null;
  dshBin: string | null;
  agyBin: string | null;
  opencodeBin: string | null;
  qoderBin: string | null;
  qoderCnBin: string | null;
  minimaxBin: string | null;
  codebuddyBin: string | null;
  /** `llama-server`, the program that runs the models on this computer. */
  localBin: string | null;
  /** Folder with the .gguf models of the `local` engine; null = not chosen. */
  localModelsDir: string | null;
  defaultModels: Record<string, string>;
  /** Per-engine user-added custom model ids (Settings → CLI → Custom models). */
  customModels: Record<string, string[]>;
  defaultEfforts: Record<string, string>;
  ompOpenaiServiceTier?: "default" | "priority" | null;
  /** Codex Fast override; null preserves ~/.codex/config.toml. */
  codexServiceTier?: "default" | "priority" | null;
  /** Load the claude.ai account's connectors in Claude Code turns (default true). */
  claudeAiConnectors?: boolean;
  /** Let Claude Code turns use the user's own browser (default false). Changed
   *  only through `setClaudeBrowser`; a whole-object save keeps the stored copy. */
  claudeBrowser?: boolean;
  /** Whether the agents get the tools for Kitsubi's window; null = not asked yet.
   *  Changed only through `setAppControl`, like `claudeBrowser`. */
  appControl?: boolean | null;
  /** Whether they may also read the pages of the Browser panel, a site at a
   *  time; null = not chosen, so each site asks. Changed only through
   *  `setAppReadPages`. */
  appReadPages?: boolean | null;
  /** Whether they may use them too: click, write, press keys. Changed only
   *  through `setAppUsePages`. */
  appUsePages?: boolean | null;
  /** The sites agents may read, or use, for good and in every project, by
   *  origin. Changed only through `setAppSite` and by the switches above. */
  appSites?: Record<string, SiteAccess>;
  /** Codex config/session home (`CODEX_HOME`); null uses ~/.codex. */
  codexHome?: string | null;
  /** Max sessions listed per workspace in the sidebar (default 5). */
  sidebarThreadLimit: number;
  /** UI font: empty/system = bundled default, custom = uploaded fontFile,
   *  otherwise a CSS font-family list of locally available fonts. */
  fontFamily: string;
  /** Absolute path of the uploaded UI font file (Settings → Appearance). */
  fontFile: string;
  /** Base UI font size in px; layout spacing stays unchanged. */
  uiFontSize: number;
  contentFontSize: number;
  codeFontSize: number;
  /** standard / medium / bold: relative to each text style. */
  uiFontWeight: string;
  /** Code font for chat, editors, diffs and terminal; same value semantics as fontFamily. */
  codeFontFamily: string;
  /** Absolute path of the uploaded code font file. */
  codeFontFile: string;
  /** Composer send gesture: "enter" (Enter sends) or "cmdEnter" (⌘/Ctrl+Enter sends). */
  composerSendShortcut: string;
  /** Keyboard shortcuts, format "cmd+ctrl+alt+shift+key" lowercase;
   *  null = unbound. Defaults live in src/features/shortcuts/actions.ts;
   *  interruptShortcut null = platform default (mac ctrl+c, win ctrl+shift+c). */
  newSessionShortcut?: string | null;
  interruptShortcut?: string | null;
  commandPaletteShortcut?: string | null;
  sidebarSearchShortcut?: string | null;
  chatSearchShortcut?: string | null;
  closeTabShortcut?: string | null;
  toggleTerminalShortcut?: string | null;
  toggleSidebarShortcut?: string | null;
  toggleSidePanelShortcut?: string | null;
  newFileShortcut?: string | null;
  saveFileShortcut?: string | null;
  openSettingsShortcut?: string | null;
  increaseUiScaleShortcut?: string | null;
  decreaseUiScaleShortcut?: string | null;
  resetUiScaleShortcut?: string | null;
  toggleChangesShortcut?: string | null;
  nextConversationShortcut?: string | null;
  previousConversationShortcut?: string | null;
  nextTabByPositionShortcut?: string | null;
  previousTabByPositionShortcut?: string | null;
  splitRightShortcut?: string | null;
  moveTabLeftShortcut?: string | null;
  moveTabRightShortcut?: string | null;
  moveTabUpShortcut?: string | null;
  moveTabDownShortcut?: string | null;
  shortcutsGuideShortcut?: string | null;
  /** Thinking-process row behavior once its thinking settles: true/absent =
   *  auto-fold (default), false = stay expanded until the user folds it. */
  thinkingAutoCollapse?: boolean | null;
  /** System notifications master switch (Settings → General → Behavior → System notifications): true/absent = enabled (default). */
  notificationsEnabled?: boolean | null;
  notificationSoundEnabled?: boolean | null;
  /** Notify when conversation turn completes: true/absent = enabled (default). */
  notifyOnCompletion?: boolean | null;
  /** Notify on interactive questions/permission/plan review: true/absent = enabled (default). */
  notifyOnQuestion?: boolean | null;
  /** Notify when conversation turn is interrupted: true/absent = enabled (default). */
  notifyOnInterrupted?: boolean | null;
  /** Notify when conversation encounters an error: true/absent = enabled (default). */
  notifyOnError?: boolean | null;
  /** Only notify when app window/session is unfocused/background: true/absent = true (default). */
  notifyWhenUnfocusedOnly?: boolean | null;
  /** Wide layout (Settings → General → Appearance): true = the chat content column fills its
   *  pane instead of the centered column (750px / 48rem by default). */
  chatWideLayout?: boolean | null;
  /** File tree entries Git ignores (Settings → General → Behavior): absent/false = listed
   *  and drawn faded, true = hidden from the tree. */
  fileTreeHideIgnored?: boolean | null;
  /** GitHub avatars for sidebar projects and tracker people (Settings → General → Behavior, #69):
   *  absent/false = off (default), the app never contacts github.com for them;
   *  true = download once into the local cache. */
  githubAvatars?: boolean | null;
  /** App update channel (Settings → About, #121): "stable" | "prerelease";
   *  absent = follow the running build (an rc build follows pre-releases).
   *  Desktop-owned: a web client's write keeps the desktop value. */
  updateChannel?: "stable" | "prerelease" | null;
  /** How each engine is paid for, chosen in Settings › Usage and costs (#113):
   *  engine id → "subscription" | "api". A missing engine is "Automatico". */
  billingOverrides?: Record<string, "subscription" | "api"> | null;
  /** Monthly budget in dollars on real spend only; null/absent = off (#113). */
  monthlyBudgetUsd?: number | null;
  /** Terminal shell override; null/empty = auto-detect. */
  terminalShellPath: string | null;
  /** DSH host address (default "127.0.0.1"). */
  dshHost?: string | null;
  /** DSH host port (default 3080). */
  dshPort?: number | null;

  /** Auto-adopt-or-spawn the DSH host on app start (default true). */
  dshAutoStart?: boolean | null;
  /** Global network proxy switch; spawned children inherit the proxy env. */
  systemProxyEnabled: boolean;
  /** Proxy URL (http/https/socks5); null = unset. */
  systemProxyUrl: string | null;
  /** Desktop companion; written only through `updateCompanion`. */
  companion?: CompanionSettings;
  /** LAN web access auto-start on app launch (Settings → Remote access → LAN access: start with the app). */
  webAccessAutoStart?: boolean | null;
  /** LAN web access fixed port (null/0 = auto). */
  webAccessPort?: number | null;
  /** LAN web access fixed auth token (null = auto generate & persist). */
  webAccessToken?: string | null;
  /** LAN web access listen address: null = the main interface's private
   *  address (automatic), "0.0.0.0" = every interface, else one IPv4. */
  webAccessBindAddress?: string | null;
}

export interface DirEntry {
  name: string;
  isDir: boolean;
  size: number;
  mtimeMs: number;
  /** Git ignores this entry (`.gitignore` / info/exclude / global excludes,
   *  and `.git` itself; tracked content never is). Only set when `listDir`
   *  was asked with `gitIgnoreRoot`; absent = not ignored / not asked. */
  ignored?: boolean;
}

export interface FileContent {
  kind: "text" | "image" | "pdf" | "binary";
  text: string | null;
  dataUrl: string | null;
  truncated: boolean;
  encoding?: "utf-8" | "gbk" | null;
  bom?: boolean;
  decodeError?: boolean;
  lineEnding?: "lf" | "crlf" | "cr" | null;
  /** Content is complete but writes are unsupported, so the editor stays
   *  read-only — distinct from `truncated`, which means partial content. */
  readOnly?: boolean;
  /** What the bytes read were: a save hands it back, and is refused with
   *  `FILE_CHANGED_ON_DISK` when the file is no longer those. */
  version?: string | null;
}

/** A piece of a file (`readFilePart`). */
export interface FilePart {
  size: number;
  /** Changes when the file does. */
  stamp: string;
  /** Base64; shorter than asked at the end of the file, or over 4 MiB. */
  data: string;
}

/** Result of `duplicate_item` / `paste_item`: the created destination. */
export interface FileOpResult {
  path: string;
  isDir: boolean;
}

/** Result of `paste_clipboard_items`: what the OS clipboard's file list
 *  produced, plus the reason each rejected item stayed behind. */
export interface PasteClipboardResult {
  created: FileOpResult[];
  failed: string[];
}

/** Host-read OS file clipboard, including its native generation counter.
 *  The counter is null where no native file clipboard bridge exists. */
export interface ClipboardFileSnapshot {
  paths: string[];
  changeCount: number | null;
}

/** A line that contains the searched text (`search_text`). `rel` is relative
 *  to the folder searched, "/" separated; `matches` are `[from, to)` ranges
 *  of `text`. */
export interface SearchHit {
  rel: string;
  line: number;
  text: string;
  matches: [number, number][];
}

export interface TextSearch {
  hits: SearchHit[];
  /** There are more lines than the ones listed. */
  more: boolean;
}

/** A file whose name matches (`search_names`), the best first. */
export interface NameHit {
  rel: string;
  /** `[from, to)` ranges of `rel`. */
  matches: [number, number][];
}
/** One render-safe snippet segment (`search_messages`): `marked` spans are
 *  the query match, everything else is plain message text. */
export interface SnippetPart {
  text: string;
  marked: boolean;
}

/** One message-content search hit: the best-matching message of a session. */
export interface MessageSearchHit {
  engine: string;
  sessionId: string;
  workspacePath: string;
  workspaceName: string | null;
  title: string;
  customTitle: string | null;
  updatedAt: number | null;
  role: string;
  snippet: SnippetPart[];
}

/** Where the user is when searching: its hits come first. */
export interface SearchNear {
  /** The open conversation. */
  engine?: string;
  sessionId?: string;
  /** Folders of the current project (its own and its worktrees'). */
  paths: string[];
}

export interface MessageSearchPage {
  hits: MessageSearchHit[];
  hasMore: boolean;
  /** Sessions still awaiting (re)indexing at query time; >0 means the
   *  hit list can grow without the query changing. */
  pending: number;
  /** Time the query itself took, microseconds — snippet build included,
   *  bookkeeping counts excluded (see history/search.rs). The palette
   *  shows it as the search-speed line. */
  elapsedUs: number;
  /** Messages in the content index the query ran against. */
  totalMessages: number;
}
/** One entry of the workspace file index (`list_file_index`). */
export interface FileIndexEntry {
  /** Workspace-relative path, "/" separators. */
  rel: string;
  isDir: boolean;
}


/** What a `/` picker entry is. Commands (`.claude/commands/*.md`) and
 *  skills (`.claude/skills/<name>/SKILL.md`) share the picker but stay
 *  distinct: the menu keys icons/badges/section grouping off this field,
 *  and per-kind merging lets a command and a skill share a name. "app" is
 *  frontend-only: injected by the picker for thock's own intercepted
 *  commands (/new, /compact), never emitted by the backend catalog.
 *  "cli" is a name the engine advertised in `system/init` but that has no
 *  file under the scanned roots (built-in commands, plugin commands/skills,
 *  MCP prompts); the payload carries the name only. */
export type SlashEntryKind = "command" | "skill" | "app" | "cli";

/** A `/` picker entry (`list_slash_commands`): workspace entries shadow
 *  global ones of the same name and kind. */
export interface SlashCommandEntry {
  /** Slash-less name; commands join directory segments with `:`
   *  ("aimax:plan"), skills use the SKILL.md directory name. */
  name: string;
  description?: string | null;
  argumentHint?: string | null;
  /** "workspace" (project `.claude/`) or "global" (CLI home). */
  source: string;
  kind: SlashEntryKind;
}
/** Avatar of a bot: a generated "paper" look, an emoji glyph, or an uploaded
 *  image file name inside the bot's directory.
 *
 *  The generated look stores only what a user picks — one of nine fold
 *  silhouettes, one of sixteen expressions, and an HSL colour. The BoardUI
 *  avatar engine fills the rest of its config from its own defaults, so the
 *  stored shape stays small and survives engine upgrades. */
export interface BotAvatar {
  type: "generated" | "emoji" | "image";
  /** emoji glyph (type=emoji) or image file name inside the bot dir. */
  value?: string;
  /** Paper silhouette: slender | pocket | petal | flower | star | heart |
   *  cloud | diamond | shield. */
  foldShape?: string;
  /** Expression of the emotion wheel, e.g. neutral | happy | curious. */
  eyes?: string;
  hue?: number;
  saturation?: number;
  /** Custom lightness; presets leave it unset. */
  lightness?: number;
  /** @deprecated first-pass fields, folded into the ones above on read. */
  shape?: string;
  color?: string;
  face?: string;
}

/** Per-bot capability switches. `skills: ["*"]` means "every skill". */
export interface BotCapabilities {
  skills: string[];
  tools: string[];
  mcpServers: string[];
}

/** Where a bot's work runs. `direct` uses the app's own model config; the
 *  CLI kinds drive a subprocess and need a `cwd`. */
export interface BotRuntimeConfig {
  kind: "direct" | "claude-code" | "codex";
  model?: string | null;
  cwd?: string | null;
  extraArgs: string[];
  permissionMode: "ask" | "auto-safe" | "full";
}

/** Memory behaviour of one bot. `memoryCharLimit` bounds the bot's own
 *  MEMORY; the global USER profile has its own limit. */
export interface BotMemoryConfig {
  enabled: boolean;
  writeApproval: boolean;
  memoryCharLimit: number;
  reviewEnabled: boolean;
  reviewEveryNTurns: number;
}

/** A bot (`bot_list`): identity + SOUL + AGENTS + capabilities + runtime +
 *  memory, stored as `~/.kitsubi/bots/<id>/{bot.json,SOUL.md,AGENTS.md}`.
 *  v1 agents (name + emoji + prompt) migrate into this shape with the prompt
 *  as `soul`. */
export interface BotConfig {
  id: string;
  /** `@`-mention handle; unique across bots. */
  slug: string;
  name: string;
  title?: string | null;
  description?: string | null;
  avatar: BotAvatar;
  /** Personality: how it talks (v1's agent prompt lands here). */
  soul: string;
  /** Work rules: what it does and how. */
  instructions: string;
  capabilities: BotCapabilities;
  runtime: BotRuntimeConfig;
  memory: BotMemoryConfig;
  source: "custom" | "builtin";
  builtinId?: string | null;
  pinned: boolean;
  hidden: boolean;
  schemaVersion: number;
  createdAt: number;
  updatedAt: number;
}

/** One persistent memory (memory/mcp.rs). `target=user` entries are shared
 *  globally with an empty `botId`; `target=memory` entries belong to the single
 *  Bot `botId`. */
export interface MemoryEntry {
  id: string;
  target: "memory" | "user";
  botId: string;
  content: string;
  /** `user` = written by hand in the panel; `agent` = written by the memory tool;
   *  `review` = written by the background review. */
  source: "user" | "agent" | "review";
  createdAt: number;
  updatedAt: number;
}

/** One ledger: entries + the characters they actually take when injected (each
 *  entry rendered as a `- content` line). */
export interface MemoryLedger {
  target: "memory" | "user";
  botId: string;
  entries: MemoryEntry[];
  used: number;
  limit: number;
}

/** A write waiting for user approval (memory/pending.rs; appears when "writes
 *  require approval" is on). The required `content`/`oldText` combination matches
 *  the memory tool: add needs content, replace needs both, remove only oldText. */
export interface PendingMemoryWrite {
  id: string;
  op: "add" | "replace" | "remove";
  target: "memory" | "user";
  botId: string;
  content?: string;
  oldText?: string;
  /** Entry id locked at staging time (replace/remove). */
  targetEntryId?: string;
  /** Original text of the target entry at staging time; approval is refused if it has changed since. */
  targetSnapshot?: string;
  /** `agent` (memory tool) | `review` (background review). */
  origin: "agent" | "review";
  createdAt: number;
}

/** Result of `memory_pending_approve`: the entry after a successful write/delete. */
export interface MemoryWriteOutcome {
  kind: "applied";
  /** null after a successful remove. */
  entry: MemoryEntry | null;
  created: boolean;
}

/** Result of `memory_review` (Rust `ReviewOutcome`). */
export interface MemoryReviewOutcome {
  status: "applied" | "staged" | "empty" | "skipped" | "failed";
  applied: number;
  staged: number;
  /** Number of entries skipped while parsing or failed while applying. */
  failed: number;
  /** Skip/failure reason (`no_channel`, `busy`, or the channel's raw error). */
  message?: string;
  at: number;
}

/** Return value of `memory_list`; `memory` is null when no Bot is selected. */
export interface MemoryView {
  memory: MemoryLedger | null;
  user: MemoryLedger;
  /** Writes waiting for user approval (this Bot's MEMORY + the global USER). */
  pending: PendingMemoryWrite[];
}

/** Structured reason a memory write was rejected (Rust `MemoryError`). `code`
 *  is for localization, `message` carries the details (what the security scan
 *  matched / the usage over the limit). */
export interface MemoryErrorPayload {
  code:
    | "bad_target"
    | "bad_scope"
    | "bad_op"
    | "db"
    | "empty"
    | "scan"
    | "limit"
    | "no_match"
    | "ambiguous"
    | "not_found"
    | "stale";
  message: string;
  kind?: "injection" | "secret" | "invisible";
  used?: number;
  limit?: number;
}

/** Partial update for `bot_update`: absent fields stay unchanged, `""`
 *  clears an optional text field. */
export type BotPatch = Partial<
  Pick<
    BotConfig,
    | "name"
    | "slug"
    | "title"
    | "description"
    | "avatar"
    | "soul"
    | "instructions"
    | "capabilities"
    | "runtime"
    | "memory"
    | "pinned"
    | "hidden"
  >
>;

/** Payload of `bot_create`. */
export interface BotCreateInput {
  name: string;
  title?: string;
  description?: string;
  avatar?: BotAvatar;
  soul?: string;
  instructions?: string;
  slug?: string;
  source?: "custom" | "builtin";
  builtinId?: string;
}

/** Provider block of the built-in agent catalog (`list_built_in_agents`). */
export interface BuiltInAgentProviderView {
  id: string;
  displayName: string;
  sourceUrl: string;
  sourceRevision: string;
  license: string;
}

/** One division (section) of the built-in catalog. `icon` is an icon
 *  name of the catalog, `color` a hex swatch used for badges. */
export interface BuiltInAgentDivisionView {
  id: string;
  order: number;
  icon: string;
  color: string;
  label: string;
  count: number;
  enabledCount: number;
}

/** One built-in catalog agent. `icon` is an emoji (null → fallback glyph). */
export interface BuiltInAgentView {
  id: string;
  divisionId: string;
  name: string;
  description: string;
  icon: string | null;
  enabled: boolean;
}

/** The full built-in catalog view (`list_built_in_agents`). */
export interface BuiltInAgentCatalogView {
  provider: BuiltInAgentProviderView;
  divisions: BuiltInAgentDivisionView[];
  agents: BuiltInAgentView[];
}

/** Full prompt of a built-in agent (`get_built_in_agent_prompt`). */
export interface BuiltInAgentPrompt {
  id: string;
  prompt: string;
  promptHash: string;
}

/** Send-time resolution of an enabled built-in agent
 *  (`resolve_enabled_built_in_agent`); fails when the agent is disabled. */
export interface ResolvedBuiltInAgent {
  id: string;
  name: string;
  icon: string | null;
  prompt: string;
  promptHash: string;
}

/** Where a custom prompt file lives: `<root>/.kitsubi/prompts/` or the
 *  app-home `~/.kitsubi/prompts/`. */
export type PromptScope = "workspace" | "global";

/** A custom prompt (`prompts_list`): one markdown file with `---`
 *  frontmatter (`description`, `argument-hint`); `name` is the filename
 *  stem, `path` the absolute file path. */
export interface CustomPromptEntry {
  name: string;
  path: string;
  description?: string;
  argumentHint?: string;
  content: string;
  scope: PromptScope;
}

/** Prompt directories for a workspace root (`prompts_dirs`). */
export interface PromptDirs {
  workspace: string;
  global: string;
}

export interface GitFileEntry {
  path: string;
  status: string;
  additions?: number;
  deletions?: number;
}

export interface GitStatus {
  branch: string;
  /** Commits ahead of / behind the upstream; absent when there is none. */
  ahead?: number;
  behind?: number;
  staged: GitFileEntry[];
  unstaged: GitFileEntry[];
  untracked: GitFileEntry[];
}

/** A branch or a tag on a commit; `head` is the branch checked out. */
export interface CommitRef {
  name: string;
  kind: "head" | "branch" | "remote" | "tag";
}

export type ResetMode = "soft" | "mixed" | "hard";

/** What an interactive rebase does with a commit. */
export interface RebaseStep {
  id: string;
  action: "pick" | "squash" | "drop";
}

export interface ReflogEntry {
  /** The commit the branch went to. */
  id: string;
  /** What moved it: "commit: …", "reset: …". */
  text: string;
  at: number;
}

export interface CommitInfo {
  id: string;
  summary: string;
  /** The message after its first line. */
  body: string;
  author: string;
  email: string;
  /** Epoch milliseconds. */
  authoredAt: number;
  /** Only when someone else (a rebase, GitHub) wrote the commit. */
  committer?: string;
  committedAt: number;
  parents: string[];
  refs: CommitRef[];
  /** On the current branch and not on its upstream yet. */
  unpushed: boolean;
}

export interface CommitLog {
  commits: CommitInfo[];
  /** There are older ones. */
  more: boolean;
  /** The repository's page on GitHub, when it is there. */
  webUrl?: string;
}

/** What a commit or a stash changed; `total` also counts files past the cap. */
export interface CommitFiles {
  files: GitFileEntry[];
  total: number;
}

export interface StashEntry {
  id: string;
  message: string;
  branch?: string;
  createdAt: number;
}

/** Both sides of an image change as data URLs; a null side means the file
 *  does not exist in that revision (added / deleted). */
export interface GitImageDiff {
  old: string | null;
  new: string | null;
}

/** Compact status for a directory that is itself a Git worktree root. */
export interface RepositorySummary {
  path: string;
  branch: string;
  changed: number;
  untracked: number;
}

/** GitHub account behind a workspace's `origin` remote; non-github.com and
 *  non-git workspaces are omitted. */
export interface WorkspaceOwner {
  path: string;
  login: string;
}

/** Per-entry git state for one loaded tree level. `repository` marks an
 *  exact repo-root directory (blue name); plain folders never carry color. */
export type FileTreeColor = "modified" | "untracked" | "repository";

export interface GitTreeLevel {
  path: string;
  files: string[];
  directories: string[];
}

export interface GitTreeStatus {
  repositories: RepositorySummary[];
  fileColors: Record<string, Record<string, FileTreeColor>>;
}

export interface BranchInfo {
  name: string;
  /** Remote-tracking branch (`origin/x`): checking it out materializes (or
   *  switches to) the local branch of the same short name. */
  isRemote: boolean;
}
export interface AppMetrics {
  /** Resident memory of the app process, bytes. */
  memoryBytes: number;
  /** CPU usage since the previous poll, percent of one core. */
  cpuPercent: number;
}
export interface LanIpEntry {
  ip: string;
  label: string;
  interfaceName?: string | null;
}

export interface WebAccessInfo {
  /** Full URL including the auth token — shareable as-is or as a QR code. */
  url: string;
  port: number;
  token: string;
  lanIp: string;
  availableIps?: LanIpEntry[];
  /** Address the listener is bound to ("0.0.0.0" = every interface). */
  bindAddress?: string;
  /** Listen-address setting the running bridge was started with (null = automatic). */
  bindChoice?: string | null;
}

export interface WebAccessBindOptions {
  /** What the automatic choice resolves to right now. */
  defaultAddress: string;
  addresses: LanIpEntry[];
}

/** An app that connected to the MCP server (its MCP clientInfo). */
export interface McpServerClient {
  name: string;
  version: string;
  lastSeenAt: number;
}

/** Part of the window, in the units of this page (site_view.rs `Area`). */
export interface SiteViewArea {
  x: number;
  y: number;
  width: number;
  height: number;
  /** `window.innerWidth`: this page can be zoomed, the window is not. */
  pageWidth: number;
}

/** What a page of the web in the Browser panel is doing. */
export interface SiteViewState {
  view: number;
  url: string;
  /** What the page calls itself; empty when it does not say. */
  title: string;
  loading: boolean;
  /** It started to draw. */
  ready: boolean;
  failed: boolean;
  canGoBack: boolean;
  /** How much of it has arrived, 0 to 100. */
  progress: number;
}

/** A link of a page of the web that belongs in a tab of its own. */
export interface SiteViewNewTab {
  view: number;
  url: string;
  /** false: it waits behind the page on screen. */
  front: boolean;
}

/** Settings → MCP server (`mcp_server_status`): desktop only. */
export interface McpServerInfo {
  enabled: boolean;
  running: boolean;
  url: string;
  /** Empty until the server is first switched on. */
  token: string;
  clients: McpServerClient[];
  /** Why the launch-time start failed, if it did. */
  startError: string | null;
}

// ---- DeepSeek Harness local host ----

/** Snapshot of the DSH local host + CLI probe (`dsh_host_status`,
 *  `dsh_host_start`). Never spawns on its own; `dsh_host_start` does. */
export interface DshHostStatus {
  installed: boolean;
  version: string | null;
  host: string;
  port: number;
  origin: string;
  autoStart: boolean;
  running: boolean;
  /** "spawned" = we launched it (and will kill it); "adopted" = pre-existing
   *  listener we attached to and never kill implicitly. */
  ownership: "spawned" | "adopted" | null;
  /** Normalized describe view (provider/model from the host's
   *  agent-default-model namespace; 0.1.2 removed raw host.describe). */
  describe: {
    provider?: string | null;
    model?: string | null;
  } | null;
  /** Web UI entry carrying the persisted launch token (BrowserAuth gates
   *  the web UI like every RPC); fall back to origin when null. */
  webUrl: string | null;
  /** Probe error, set only when the host is down. */
  error: string | null;
}

/** Managed-CLI local version + npm registry latest (`cli_version_status`). */
export interface CliVersionStatus {
  engine: string;
  installed: boolean;
  localVersion: string | null;
  latestVersion: string | null;
  updateAvailable: boolean;
  /** How install/update acts: "npm" | "native"; null = no action (grok). */
  updateKind: "npm" | "native" | null;
}
/** Confirm-dialog execution plan for a one-click install/update. */
export interface CliUpdatePlan {
  engine: string;
  action: "install" | "update";
  /** "npm" | "native" | "none". */
  kind: string;
  /** Exact argv that will execute. */
  command: string[];
  /** Copy-paste fallback for a manual run. */
  manualCommand: string;
  /** Official installer scripts run in the built-in terminal: the exact line
   *  to type there (completion marker included). Null for in-app npm runs. */
  terminalCommand: string | null;
  canRun: boolean;
  blockers: string[];
  platform: string;
}

/** Mirrors window_chrome::WindowChrome (apps/desktop/src-tauri). */
export interface WindowChrome {
  /** The native window was created transparent (fixed until a restart). */
  builtTransparent: boolean;
  /** The display can blend a transparent window right now. */
  compositing: boolean;
  /** The page may paint see-through: builtTransparent && compositing. */
  transparent: boolean;
  /** GTK gtk-decoration-layout, e.g. "appmenu:close"; null when unknown. */
  buttonLayout: string | null;
}

// ==================== Typed invoke wrappers ====================
// Shared in-flight/cached app-settings promise: startup, the settings page
// and the chat store all read the same settings, so fetch once.
let settingsPromise: Promise<AppSettings> | null = null;
// Backend writes that bypass update_app_settings (the companion's
// settings) broadcast this event; drop the shared cache in every window so
// a later read-modify-write save cannot resurrect the pre-write values.
void listen("settings://changed", () => {
  settingsPromise = null;
});

function fetchAppSettings(): Promise<AppSettings> {
  return (settingsPromise ??= invoke<AppSettings>("get_app_settings").catch((e) => {
    // Allow retry after a failed fetch instead of caching the rejection.
    settingsPromise = null;
    throw e;
  }));
}

// ---- pi-family (pi/omp) provider auth & custom providers (provider auth) ----

export type PiFamilyAuthState = "configured" | "none";
export type PiFamilyKeySource = "literal" | "command" | "envRef";

export interface PiFamilyAuthProviderSnapshot {
  id: string;
  envVar: string | null;
  state: PiFamilyAuthState;
  maskedKey?: string;
  keySource?: PiFamilyKeySource;
}

export interface PiFamilyAuthListResult {
  store: { path: string; kind: "authJson" | "sqlite"; exists: boolean };
  providers: PiFamilyAuthProviderSnapshot[];
  /** Provider ids holding an active OAuth credential (raw store ids — pi
   * lands ChatGPT subscription logins under `openai-codex`). */
  oauthProviders: string[];
}

export interface PiFamilyCustomProviderSummary {
  id: string;
  name: string | null;
  baseUrl: string | null;
  api: string | null;
  modelCount: number;
  hasApiKey: boolean;
}

export interface PiFamilyModelsConfigReadResult {
  file: { path: string; format: "json" | "yaml"; exists: boolean };
  text: string | null;
  template: string;
  providers: PiFamilyCustomProviderSummary[];
  parseError: string | null;
}

export interface OfficialConfigFile {
  /** Absolute path — the pane label, and the write-back key. */
  path: string;
  /** Editor language mode: "json" | "toml". */
  format: string;
  /** Live file content; "" when absent (`exists` distinguishes). */
  content: string;
  exists: boolean;
}

export interface OfficialConfigDraft {
  path: string;
  content: string;
}

/** Choice and behaviour of the desktop companion (settings.rs). */
export interface CompanionSettings {
  enabled: boolean;
  /** Id of one of the companions (models.ts in @thock/pet). */
  selected: string;
  /** When it shows: only when it has something to say, also while an agent
   *  works, or always. */
  when: "needed" | "working" | "always";
  /** Permissions can be answered from its card. */
  answer: boolean;
  size: "small" | "medium" | "large";
  motion: "lively" | "calm";
  position?: { x: number; y: number } | null;
}

/** Room on each side of the companion on its screen, in CSS pixels. */
export interface CompanionPlace {
  left: number;
  right: number;
}

/** Native host and resolved shell behind a terminal PTY. Web-access clients
 * must use this rather than their browser platform when quoting input. */
export interface TerminalHostInfo {
  platform: string;
  shellPath: string;
}

/** File about to be published; `path` is the real one behind a symlink. */
export interface ArtifactFileInfo {
  path: string;
  name: string;
  bytes: number;
  /** Page this file was published to before: publishing updates it. */
  existingUrl: string | null;
}

export interface ArtifactPublished {
  url: string;
  title: string | null;
  updated: boolean;
  /** False: the page exists but its link could not be saved for next time. */
  remembered: boolean;
}

/** What Codex is signed in with, as its own CLI says. */
export interface CodexAccount {
  /** null: nobody is signed in. */
  kind: "chatgpt" | "apiKey" | "other" | null;
  /** ChatGPT plan ("plus", "pro", …). */
  plan: string | null;
  /** False when Codex's config points to a provider without OpenAI sign-in. */
  needsOpenai: boolean;
}

/** An HTML page made in a conversation (crates/thock-files/src/artifacts.rs). */
export interface Artifact {
  path: string;
  name: string;
  title: string;
  /** Conversation that made it: `<engine>/<session id>`. */
  session: string | null;
  workspace: string | null;
  createdAt: number;
  updatedAt: number;
  versions: Array<{ n: number; at: number }>;
  /** The version the file holds now. */
  current: number | null;
  hasScripts: boolean;
  /** An agent wrote it in the chat: its scripts start by themselves. */
  made: boolean;
  /** A template waiting for a build (a `BUNDLE` comment marker or `{{…}}`): its code is
   *  shown instead of the broken page. */
  placeholder: boolean;
  missing: boolean;
  publishedUrl: string | null;
}

/** A page a command may have made during a turn (`artifactScan`). */
export interface ArtifactFound {
  path: string;
  /** Unix ms; null where the file system keeps no creation time. */
  created: number | null;
  modified: number;
  /** Inside the conversation's `artifacts/` folder. */
  inArtifacts: boolean;
}

/** The conversation to measure, launched as its next message would be. */
export interface ContextTarget {
  workspacePath: string;
  sessionId: string | null;
  model: string | null;
  providerId: string | null;
  /** What the user switched off for this chat (Claude). */
  contextOff?: { skills: string[]; mcp: string[]; plugins: string[] };
}
/** A `/btw` question, and what its model has to know. */
export interface AsideQuestion {
  engine: string;
  effort: string | null;
  question: string;
  /** Earlier ones of the same panel. */
  history: { question: string; response: string }[];
  /** What was said so far, in words, for an engine that cannot read it. */
  conversation: string;
}
export interface ContextItem {
  /** Skill or server name; the path for an instructions file. */
  name: string;
  tokens: number;
  switchable: boolean;
  /** Id of the installed plugin a skill comes from. */
  plugin?: string;
}
export interface ContextUsage {
  total: number;
  max: number;
  system: number;
  messages: number;
  mcp: ContextItem[];
  skills: ContextItem[];
  instructions: ContextItem[];
  projectOff: { skills: string[]; mcp: string[]; plugins: string[] };
  /** Servers that had not answered yet: not counted. */
  pending: number;
}
export interface ContextMessages {
  groups: Record<string, number>;
  files: Record<string, number>;
  grown: Record<string, number>;
}

export const ipc = {
  // config
  getCliConfig: () => invoke<CliConfig>("get_cli_config"),
  upsertProvider: (engine: string, id: string, json: unknown) =>
    invoke<void>("upsert_provider", { engine, id, json }),
  deleteProvider: (engine: string, id: string) =>
    invoke<void>("delete_provider", { engine, id }),
  setCurrentProvider: (engine: string, id: string) =>
    invoke<void>("set_current_provider", { engine, id }),
  /** Native config files of this engine (Official config editor). Empty for
   *  engines whose official state lives in auth stores. */
  providerFilePaths: (engine: string) =>
    invoke<string[]>("provider_file_paths", { engine }),
  /** Editable files of the engine's Official config (pane order); empty for
   *  pi/omp/dsh, whose official state lives in auth stores. */
  officialConfigRead: (engine: string) =>
    invoke<OfficialConfigFile[]>("official_config_read", { engine }),
  /** Gated backend-side on Official config being the active configuration. */
  officialConfigWrite: (engine: string, files: OfficialConfigDraft[]) =>
    invoke<void>("official_config_write", { engine, files }),
  reorderProviders: (engine: string, ids: string[]) =>
    invoke<void>("reorder_providers", { engine, ids }),
  setEngineEnabled: (engine: string, enabled: boolean) =>
    invoke<void>("set_engine_enabled", { engine, enabled }),
  // pi/omp provider auth (auth.json for pi, agent.db auth_credentials for omp)
  piFamilyAuthList: (engine: string) =>
    invoke<PiFamilyAuthListResult>("pi_family_auth_list", { engine }),
  piFamilyAuthSetApiKey: (engine: string, providerId: string, key: string) =>
    invoke<void>("pi_family_auth_set_api_key", { engine, providerId, key }),
  piFamilyAuthDeleteCredential: (engine: string, providerId: string) =>
    invoke<void>("pi_family_auth_delete_credential", { engine, providerId }),
  // pi/omp custom providers (models.json for pi, models.yml for omp)
  piFamilyModelsConfigRead: (engine: string) =>
    invoke<PiFamilyModelsConfigReadResult>("pi_family_models_config_read", { engine }),
  piFamilyModelsConfigWrite: (engine: string, text: string) =>
    invoke<void>("pi_family_models_config_write", { engine, text }),
  /** Fetch models: probe the channel's /v1/models endpoint for its model list. */
  fetchProviderModels: (baseUrl: string, apiKey: string) =>
    invoke<ProviderModelList>("fetch_provider_models", { baseUrl, apiKey }),
  // settings
  getAppSettings: fetchAppSettings,
  /** De-cached read: settings the backend changed on its own (the pairing key
   *  rotates after a pairing and on a timer) never pass through a write here,
   *  so the cached copy would keep showing the retired code. */
  refreshAppSettings: () => {
    settingsPromise = null;
    return fetchAppSettings();
  },
  setWorkspaceDefaultEngine: async (workspaceId: string, engine: string) => {
    const engines = await invoke<Record<string, string>>("set_workspace_default_engine", { workspaceId, engine });
    settingsPromise = null;
    return engines;
  },
  updateAppSettings: async (settings: AppSettings) => {
    await invoke<void>("update_app_settings", { settings });
    // Drop the cache instead of caching `settings`: the backend adjusts what
    // it stores (it mints the pairing key, drops rejected bin paths), and a
    // write must never seed the shared copy with something the backend did
    // not answer — one bad value here blanks every settings page.
    settingsPromise = null;
  },
  /** Raw bytes of an uploaded font file, base64-encoded (Settings → Appearance): the
   *  webview cannot read the native dialog's file itself. */
  readFontFile: (path: string) => invoke<string>("read_font_file", { path }),
  /** Font families installed on this computer (Settings › Interface font
   *  pickers); read in process by the backend, desktop only. */
  listSystemFonts: () => invoke<Array<{ family: string; monospace: boolean }>>("list_system_fonts"),
  /** The user's browser in Claude chats (claude_browser.rs): desktop only. */
  setClaudeBrowser: async (on: boolean) => {
    const link = await invoke<ClaudeBrowserLink>("claude_browser_set", { on });
    settingsPromise = null;
    return link;
  },
  /** The agents' tools for Kitsubi's window (app_link.rs): desktop only. */
  setAppControl: async (on: boolean) => {
    await invoke<void>("app_control_set", { on });
    settingsPromise = null;
  },
  setAppReadPages: async (on: boolean) => {
    await invoke<void>("app_read_pages_set", { on });
    settingsPromise = null;
  },
  /** The user's click on a request (`agent-requests.ts`): one file an agent asked
   *  for outside the projects, until Kitsubi closes. */
  allowAgentFile: (path: string, publish: boolean) => invoke<void>("app_file_allow", { path, publish }),
  setAppUsePages: async (on: boolean) => {
    await invoke<void>("app_use_pages_set", { on });
    settingsPromise = null;
  },
  /** The user's "always" for one site; null takes it back. */
  setAppSite: async (origin: string, access: SiteAccess | null) => {
    await invoke<void>("app_site_set", { origin, access });
    settingsPromise = null;
  },
  /** Ends what an agent is doing in a page of the Browser panel (site_act.rs). */
  stopSiteAct: () => invoke<void>("site_act_stop"),
  // Desktop companion (companion_overlay.rs): desktop only.
  updateCompanion: async (patch: Partial<Omit<CompanionSettings, "position">>) => {
    const saved = await invoke<CompanionSettings>("companion_update", { patch });
    settingsPromise = null;
    return saved;
  },
  setCompanionShown: (shown: boolean) => invoke<void>("companion_set_shown", { shown }),
  /** The only areas of the companion's window that take clicks. */
  setCompanionHitAreas: (areas: { x: number; y: number; width: number; height: number }[]) =>
    invoke<void>("companion_set_hit_areas", { areas }),
  /** null where the system does not tell a window its place (Wayland). */
  companionPlace: () => invoke<CompanionPlace | null>("companion_place"),
  /** The user dropped it somewhere: remembered, and its new surroundings. */
  companionMoved: () => invoke<CompanionPlace | null>("companion_moved"),
  /** "system" clears the native override so the window follows the OS. */
  setWindowTheme: (theme: "system" | "light" | "dark") =>
    invoke<void>("set_window_theme", { theme }),
  /** Restart the app now (for settings such as titlebar style that need a restart). */
  restartApp: () => invoke<void>("restart_app"),
  /** Main window chrome (window_chrome.rs): transparency actually in effect
   *  and the desktop's title-bar button layout. Updates arrive as the
   *  "window-chrome://changed" event (features/settings/window-chrome.ts). */
  getWindowChrome: () => invoke<WindowChrome>("get_window_chrome"),
  // This computer (desktop only: the web bridge does not route them)
  /** "Open Kitsubi at login"; null where the system offers no way. */
  autostartGet: () => invoke<boolean | null>("autostart_get"),
  autostartSet: (enabled: boolean) => invoke<void>("autostart_set", { enabled }),
  /** Ask the system not to sleep, or let it again. False = it cannot. */
  keepAwake: (on: boolean) => invoke<boolean>("keep_awake", { on }),
  /** Icon in the computer's own bar (tray.rs); false where the desktop has no
   *  place for it. Use features/tray of workbench, which remembers the choice. */
  trayAvailable: () => invoke<boolean>("tray_available"),
  trayShow: (labels: { tasks: string; app: string }) => invoke<void>("tray_show", { labels }),
  trayHide: () => invoke<void>("tray_hide"),
  /** The small window the icon opens. */
  tasksWindowHide: () => invoke<void>("tasks_window_hide"),
  mainWindowShow: () => invoke<void>("main_window_show"),
  // The pages of the web in the Browser panel, by number (site_view.rs): Linux
  // only. They are drawn by the system above this page, which only says where. Use
  // features/site of workbench, which keeps these in order.
  siteViewOpen: (view: number, url: string) => invoke<void>("site_view_open", { view, url }),
  /** null hides it; `inFront` is what of Kitsubi's must stay above it. */
  siteViewPlace: (view: number, area: SiteViewArea | null, inFront: SiteViewArea[]) => invoke<void>("site_view_place", { view, area, inFront }),
  siteViewGo: (view: number, step: "back" | "reload" | "mute" | "unmute") => invoke<void>("site_view_go", { view, step }),
  siteViewClose: (view: number) => invoke<void>("site_view_close", { view }),
  /** Start the engine for the next page, or let it go; nothing is loaded. */
  siteViewWarm: (on: boolean) => invoke<void>("site_view_warm", { on }),
  /** The copies of pages on this computer; the sign-ins stay. */
  siteViewClearCache: () => invoke<void>("site_view_clear_cache"),
  // engine
  sendMessage: (args: {
    /** Route events before the send invocation resolves (older callers may omit). */
    runId?: string;
    engine: string;
    workspacePath: string;
    sessionId: string | null;
    prompt: string;
    promptContributions: Array<{
      id: string;
      content: string;
      placement: "system-tail" | "request-tail";
      visibility: "internal";
      persistence: "turn" | "session";
    }>;
    /** A `/compact` intercepted by thock itself (bottom button or built-in app
     *  command): OMP uses the native compact RPC command instead. A user-defined
     *  directory command with the same name does not carry this flag and is
     *  still sent to the CLI as a plain prompt. */
    nativeCompact?: boolean;
    imagePaths: string[] | null;
    model: string | null;
    effort: string | null;
    permission: string | null;
    providerId: string | null;
    /** Memory: mount the memory MCP tool for this session and bind it to this Bot
     *  (passed only when the Bot has memory on and the engine supports mounting). */
    memoryBot?: string | null;
    /** Skills and MCP servers left out of this conversation, and how full it
     *  gets (percent) before Claude Code sums it up by itself (Claude only). */
    contextOff?: { skills: string[]; mcp: string[]; plugins: string[]; compactAt?: number } | null;
  }) => invoke<SendResult>("send_message", args),
  /** What fills a Claude conversation. Starts a short-lived CLI: only on a
   *  click of the user (claude_context.rs). */
  contextUsage: (target: ContextTarget) => invoke<ContextUsage>("context_usage", { target }),
  /** Estimated weight of the stored messages, by kind and by file read. */
  contextMessages: (sessionId: string) => invoke<ContextMessages>("context_messages", { sessionId }),
  /** The conversation in a page, to start a new chat from. */
  contextSummary: (target: ContextTarget, requestId: string) =>
    invoke<string>("context_summary", { target, requestId }),
  /** The message of a commit written from `material` (recent titles and the
   *  diff), by the default Claude model without tools; only on a click.
   *  `contextSummaryCancel` stops it. */
  commitMessage: (material: string, requestId: string) =>
    invoke<string>("commit_message", { material, requestId }),
  /** `/btw`: an answer from what the conversation holds, without tools and
   *  outside it. `contextSummaryCancel` stops it. */
  sideQuestion: (target: ContextTarget, aside: AsideQuestion, requestId: string) =>
    invoke<string>("side_question", { target, aside, requestId }),
  contextSummaryCancel: (requestId: string) => invoke<void>("context_summary_cancel", { requestId }),
  /** Skill, whole plugin or MCP server on/off for every chat of the project (desktop only). */
  contextSetProject: (workspacePath: string, kind: "skill" | "plugin" | "mcp", name: string, enabled: boolean) =>
    invoke<void>("context_set_project", { workspacePath, kind, name, enabled }),
  contextReadInstructions: (path: string) => invoke<string>("context_read_instructions", { path }),
  /** Rejects with "changed" when the file is no longer `before` (desktop only). */
  contextWriteInstructions: (path: string, before: string, content: string) =>
    invoke<void>("context_write_instructions", { path, before, content }),
  /** Prewarm the resident OMP ACP daemon (with a sessionId it also preloads the
   *  session, without creating a user turn). */
  prewarmOmpSession: (args: {
    workspacePath: string;
    sessionId: string | null;
    model: string | null;
    effort: string | null;
    permission: string | null;
    providerId: string | null;
    memoryBot: string | null;
  }) => invoke<void>("prewarm_omp_session", args),
  /** Close an idle session handle in the resident OMP ACP daemon (frees memory;
   *  the daemon and other sessions are unaffected). */
  closeOmpSession: (sessionId: string) =>
    invoke<void>("close_omp_session", { sessionId }),
  /** End the CLI kept for a session's next turn (its tab was closed); a running
   *  turn is left alone. */
  closeIdleProcess: (sessionId: string) =>
    invoke<void>("close_idle_process", { sessionId }),
  interruptSession: (sessionId: string) =>
    invoke<boolean>("interrupt_session", { sessionId }),
  /** Which of these run ids the host still runs: the orphan sweep asks
   *  before settling a run that has gone silent. */
  liveRuns: (runIds: string[]) => invoke<string[]>("live_runs", { runIds }),
  /** Live activity facts for these runs (run-status panel; polled only while
   *  the panel is open). Runs the host no longer tracks are absent. */
  runActivity: (runIds: string[]) =>
    invoke<RunActivitySnapshot[]>("run_activity", { runIds }),
  listEngines: () => invoke<EngineInfo[]>("list_engines"),
  /** Persist a clipboard image to app home; returns its absolute path so it
   * can flow through the same path-based image pipeline as picked files. */
  savePastedImage: (dataBase64: string, extension: string) =>
    invoke<string>("save_pasted_image", { dataBase64, extension }),
  /** Copy explicitly user-picked files into the app sandbox and return the
   * new paths (same order). Picked paths live outside the sandbox, so the
   * engines' path-based image pipeline cannot read them in place. */
  importAttachments: (paths: string[]) => invoke<string[]>("import_attachments", { paths }),
  /** Host-read OS clipboard snapshot (Finder / Explorer file copies expose
   *  no path to the webview). Rejects on a real read failure; the web bridge
   *  has no OS pasteboard and returns an empty snapshot with no generation. */
  clipboardFileSnapshot: () => invoke<ClipboardFileSnapshot>("clipboard_file_snapshot"),
  /** Files or image of a paste the page sees as empty, as paths (Linux; empty
   *  elsewhere). Desktop only, on the user's paste. */
  clipboardPastePaths: () => invoke<string[]>("clipboard_paste_paths"),
  /** The OS clipboard generation alone. Unlike a snapshot it never opens the
   *  clipboard, so it answers while another program holds it; null where no
   *  native generation exists (Linux, the web bridge). */
  clipboardChangeCount: () => invoke<number | null>("clipboard_change_count"),
  /** Replace the OS clipboard with a file list, so Finder / Explorer paste
   *  the actual items. Rejects when the host cannot write; the in-app tree
   *  clipboard still carries the item (Linux has no native bridge). */
  setClipboardFilePaths: (paths: string[]) =>
    invoke<void>("clipboard_set_file_paths", { paths }),
  listEngineModels: (engine: string, force?: boolean) =>
    withGrantRetry(() =>
      invoke<EngineCatalog>("list_engine_models", {
        engine,
        ...(force ? { force: true } : {}),
      }),
    ),
  // history
  listSessions: () => invoke<SessionMeta[]>("list_sessions"),
  listArchivedSessions: () => invoke<SessionMeta[]>("list_archived_sessions"),
  archiveSession: (session: SessionMeta) =>
    invoke<void>("archive_session", { session }),
  restoreSession: (engine: string, sessionId: string) =>
    invoke<void>("restore_session", { engine, sessionId }),
  readSessionFile: (engine: string, sessionId: string) =>
    invoke<SessionFileDocument>("read_session_file", { engine, sessionId }),
  writeSessionFile: (engine: string, sessionId: string, content: string, expectedVersion: string) =>
    invoke<SessionFileDocument>("write_session_file", { engine, sessionId, content, expectedVersion }),
  openSessionFileInDefaultEditor: (engine: string, sessionId: string) =>
    invoke<void>("open_session_file_in_default_editor", { engine, sessionId }),
  loadSessionPage: (
    engine: string,
    sessionId: string,
    limit?: number,
    beforeSeq?: number | null,
    forceReload?: boolean,
  ) => invoke<SessionPage>("load_session_page", { engine, sessionId, limit, beforeSeq, forceReload }),
  /** History pages carry `thock-image:<sha>.<ext>` references instead of
   *  base64. `full` returns the original for the lightbox; otherwise a
   *  bounded thumbnail is generated once and cached by the backend. */
  loadSessionImage: (reference: string, full?: boolean) =>
    invoke<string>("load_session_image", { reference, full }),
  /** Full-text search over message bodies (command palette, session search).
   *  FTS5 trigram when every token is ≥3 chars, exact AND-substring LIKE
   *  otherwise. `near` lists the open conversation first, then its project. */
  searchMessages: (
    query: string,
    limit?: number,
    offset?: number,
    near?: SearchNear,
  ) =>
    invoke<MessageSearchPage>("search_messages", { query, limit, offset, near }),
  deleteSession: (engine: string, sessionId: string) =>
    invoke<void>("delete_session", { engine, sessionId }),
  /** A small group of conversations, each with how it went. The lists refresh
   *  only after the call with `last`, which may carry none. */
  applyToSessions: (action: SessionAction, sessions: SessionMeta[], last: boolean) =>
    invoke<SessionOutcome[]>("apply_to_sessions", { action, sessions, last }),
  pinSession: (engine: string, sessionId: string, pinned: boolean) =>
    invoke<void>("pin_session", { engine, sessionId, pinned }),
  renameSession: (engine: string, sessionId: string, title: string) =>
    invoke<void>("rename_session", { engine, sessionId, title }),
  /** Session fork: **persisted on click**. In this step the backend writes the
   *  trimmed prefix as the branch transcript and registers the `sessions` row;
   *  the returned `ForkPlan` carries the new session id (see `engine/fork/mod.rs`
   *  and `docs/design/session-fork-conversation.md` §2.3).
   *  Every message after the branch is a **plain continuation**; the send path
   *  has no fork fields. Omitting `anchor` forks at the tip (end of the last
   *  complete turn). */
  forkSession: (
    engine: string,
    sessionId: string,
    anchor?: { userTextSha256: string; seqHint?: number; tailOccurrence?: number } | null,
  ) =>
    invoke<ForkPlan>("fork_session", {
      engine,
      sessionId,
      at: anchor ?? null,
    }),
  /** Remember the model id this session ran ("provider/model", as the picker
   * spells it) — the engine's own transcript keeps only the bare name, so
   * this is what survives a restart or another client. */
  rememberSessionModel: (engine: string, sessionId: string, model: string) =>
    invoke<void>("remember_session_model", { engine, sessionId, model }),
  /** Remember the reasoning level a session ran, so reopening it — here, in
   *  another window, or on the phone — keeps that level. */
  rememberSessionEffort: (engine: string, sessionId: string, effort: string) =>
    invokePersisted<void>(`session-effort:${engine}\0${sessionId}`, "remember_session_effort", {
      engine,
      sessionId,
      effort,
    }),
  /** Remember the in-app channel a session ran, so reopening it keeps that
   *  channel without rewriting the CLI's own config file. */
  rememberSessionProvider: (engine: string, sessionId: string, providerId: string) =>
    invoke<void>("remember_session_provider", { engine, sessionId, providerId }),
  rescanSessions: () => invoke<void>("rescan_sessions"),
  listWorkspaces: () => invoke<Workspace[]>("list_workspaces"),
  addWorkspace: (path: string, meta?: Record<string, unknown>) =>
    invoke<Workspace>("add_workspace", { path, meta: meta ?? null }),
  /** Register a git worktree as a child workspace of `parentId`. The Rust
   *  side validates the parent row exists. */
  addWorktreeWorkspace: (path: string, parentId: string, meta?: Record<string, unknown>) =>
    invoke<Workspace>("add_workspace", {
      path,
      meta: meta ?? null,
      kind: "worktree",
      parentId,
    }),
  reorderWorkspaces: (ids: string[]) => invoke<void>("reorder_workspaces", { ids }),
  setWorkspacePinned: (id: string, pinned: boolean) => invoke<void>("set_workspace_pinned", { id, pinned }),
  removeWorkspace: (id: string) => invoke<void>("remove_workspace", { id }),
  setWorkspaceGroup: (id: string, groupId: string | null) =>
    invoke<void>("set_workspace_group", { id, groupId }),
  // terminal
  terminalHostInfo: () => invoke<TerminalHostInfo>("terminal_host_info"),
  /** Shells installed in the usual places, for Settings › General. */
  terminalShells: () => invoke<{ name: string; path: string }[]>("terminal_shells"),
  /** Idempotent: re-opening a live session id is a no-op on the backend. */
  /** With a `nonce` (lowercase hex) a shell we know prints the marks of its
   *  commands, each with that word; true when it does. */
  terminalOpen: (args: { id: string; cwd: string; cols: number; rows: number; nonce?: string }) =>
    invoke<boolean>("terminal_open", args),
  /** Whether the running program shows what is typed (`echo`) and reads it by
   *  lines (`canonical`). */
  terminalInputMode: (id: string) =>
    invoke<{ echo: boolean; canonical: boolean }>("terminal_input_mode", { id }),
  terminalWrite: (id: string, data: string) =>
    invoke<void>("terminal_write", { id, data }),
  terminalResize: (id: string, cols: number, rows: number) =>
    invoke<void>("terminal_resize", { id, cols, rows }),
  /** No-op when the session is already gone. */
  terminalClose: (id: string) => invoke<void>("terminal_close", { id }),
  // files — every command goes through withGrantRetry so an outside-roots
  // rejection becomes a one-click grant prompt + retry (see lib/grant.ts).
  /** `gitIgnoreRoot` (the file tree's root) opts into per-entry `ignored`
   *  flags; callers that only need names leave it out and skip the Git work. */
  listDir: (path: string, opts?: { gitIgnoreRoot?: string }) =>
    withGrantRetry(() =>
      invoke<DirEntry[]>("list_dir", { path, gitIgnoreRoot: opts?.gitIgnoreRoot }),
    ),
  /** `listDir` without the question: a folder nobody allowed is refused
   *  (`isOutsideError`), for lists that follow what is being typed. */
  listAllowedDir: (path: string) => invoke<DirEntry[]>("list_dir", { path }),
  readFile: (path: string, encoding?: "utf-8" | "gbk") =>
    withGrantRetry(() => invoke<FileContent>("read_file", { path, encoding: encoding ?? null })),
  readFilePart: (path: string, start: number, length: number) =>
    withGrantRetry(() => invoke<FilePart>("read_file_part", { path, start, length })),
  writeFile: (
    path: string,
    content: string,
    encoding?: "utf-8" | "gbk",
    bom?: boolean,
    lineEnding?: "lf" | "crlf" | "cr",
    /** The version read: without it the file is written whatever it holds. */
    expectedVersion?: string | null,
  ) =>
    withGrantRetry(() => invoke<string | null>("write_file", {
      path,
      content,
      encoding: encoding ?? null,
      bom: bom ?? false,
      lineEnding: lineEnding ?? null,
      expectedVersion: expectedVersion ?? null,
    })),
  createDir: (path: string) => withGrantRetry(() => invoke<void>("create_dir", { path })),
  /** Fails when the file already exists (unlike write_file, which overwrites). */
  /** Desktop only: the host asks where, writes the text there and tells the
   *  path; null when the user gave up. The path never goes from here to there. */
  saveTextAs: (content: string, title: string, name: string, folder: string | null) =>
    invoke<{ path: string; version: string | null } | null>("save_text_as", { content, title, name, folder }),
  createFile: (path: string) => withGrantRetry(() => invoke<void>("create_file", { path })),
  renameItem: (from: string, to: string) =>
    withGrantRetry(() => invoke<void>("rename_item", { from, to })),
  trashItem: (path: string) => withGrantRetry(() => invoke<void>("trash_item", { path })),
  duplicateItem: (path: string) =>
    withGrantRetry(() => invoke<FileOpResult>("duplicate_item", { path })),
  pasteItem: (source: string, targetDir: string) =>
    withGrantRetry(() => invoke<FileOpResult>("paste_item", { source, targetDir })),
  /** Copy whatever file list the OS clipboard holds into `targetDir`. The
   *  host reads the clipboard itself — source paths never come over IPC —
   *  and the web bridge answers with an empty list. */
  pasteClipboardItems: (targetDir: string) =>
    withGrantRetry(() =>
      invoke<PasteClipboardResult>("paste_clipboard_items", { targetDir }),
    ),
  /** Lines that contain `query` as it is written. A client runs one search at
   *  a time: a higher `turn` stops the running one, which then rejects, and an
   *  empty query only stops it. */
  searchText: (path: string, query: string, client: string, turn: number) =>
    withGrantRetry(() => invoke<TextSearch>("search_text", { path, query, client, turn })),
  /** Files whose name (or path) matches `query`, the best first. */
  searchNames: (path: string, query: string) =>
    withGrantRetry(() => invoke<NameHit[]>("search_names", { path, query })),
  /** Whole-tree file index for the composer @-mention picker (relative
   * paths; backend caps at 20k entries). */
  listFileIndex: (path: string, includeIgnored = false) =>
    withGrantRetry(() =>
      invoke<FileIndexEntry[]>("list_file_index", { path, includeIgnored }),
    ),
  /** Catalog for the composer `/` picker (workspace `.claude/commands` +
   *  `.claude/skills`, plus the global skill roots of the CLIs the app
   *  drives — Claude home, `$CODEX_HOME/skills` incl. `.system`,
   *  `~/.agents/skills`, Codex plugin cache). Commands and skills are
   *  distinguished by `entry.kind`. */
  listSlashCommands: (path: string) =>
    withGrantRetry(() => invoke<SlashCommandEntry[]>("list_slash_commands", { path })),
  // bots — one directory per bot under ~/.kitsubi/bots (app home, so no
  // grant flow); picked via the composer `#` menu, managed in settings.
  // bot_update takes a patch; absent fields stay unchanged.
  listBots: () => invoke<BotConfig[]>("bot_list"),
  createBot: (input: BotCreateInput) => invoke<BotConfig>("bot_create", { input }),
  updateBot: (id: string, patch: BotPatch) =>
    invoke<BotConfig | null>("bot_update", { id, patch }),
  deleteBot: (id: string) => invoke<boolean>("bot_delete", { id }),
  duplicateBot: (id: string) => invoke<BotConfig | null>("bot_duplicate", { id }),
  // Memory (memory/mcp.rs): two ledgers, pre-write scan + capacity gate. A failed
  // write rejects with a MemoryErrorPayload (object, or JSON string); turn it
  // into user-readable text with memoryErrorMessage.
  memoryList: (botId: string | null) => invoke<MemoryView>("memory_list", { botId }),
  memoryAdd: (args: { botId: string | null; target: "memory" | "user"; content: string }) =>
    invoke<MemoryEntry>("memory_add", args),
  memoryUpdate: (id: string, content: string) =>
    invoke<MemoryEntry>("memory_update", { id, content }),
  memoryRemove: (id: string) => invoke<void>("memory_remove", { id }),
  memoryClear: (args: { botId: string | null; target: "memory" | "user" }) =>
    invoke<number>("memory_clear", args),
  memoryPendingApprove: (id: string) =>
    invoke<MemoryWriteOutcome>("memory_pending_approve", { id }),
  memoryPendingReject: (id: string) =>
    invoke<PendingMemoryWrite>("memory_pending_reject", { id }),
  /** Background review: distills a conversation through the engine's configured
   *  API channel. Failure reasons come back in the return value
   *  (status=skipped/failed); it does not throw. */
  memoryReview: (args: {
    botId: string;
    engine: string;
    providerId?: string | null;
    model?: string | null;
    transcript: string;
  }) => invoke<MemoryReviewOutcome>("memory_review", args),
  // built-in agent catalog — bundled read-only personas (resources/
  // agent-catalogs); enabled ids live in app settings. The composer `#`
  // menu merges enabled ones; sendPrompt resolves the current prompt via
  // resolveEnabledBuiltInAgent at send time.
  listBuiltInAgents: (locale: string) =>
    invoke<BuiltInAgentCatalogView>("list_built_in_agents", { locale }),
  setBuiltInAgentEnabled: (agentId: string, enabled: boolean) =>
    invoke<null>("set_built_in_agent_enabled", { agentId, enabled }),
  setBuiltInAgentDivisionEnabled: (divisionId: string, enabled: boolean) =>
    invoke<null>("set_built_in_agent_division_enabled", { divisionId, enabled }),
  getBuiltInAgentPrompt: (agentId: string) =>
    invoke<BuiltInAgentPrompt>("get_built_in_agent_prompt", { agentId }),
  resolveEnabledBuiltInAgent: (agentId: string) =>
    invoke<ResolvedBuiltInAgent>("resolve_enabled_built_in_agent", { agentId }),
  // custom prompts — markdown + frontmatter files under
  // <root>/.kitsubi/prompts (workspace scope) or ~/.kitsubi/prompts
  // (global scope); picked via the composer `!` menu, managed in settings.
  listPrompts: (path: string) =>
    withGrantRetry(() => invoke<CustomPromptEntry[]>("prompts_list", { path })),
  createPrompt: (
    path: string,
    scope: PromptScope,
    input: { name: string; description?: string; argumentHint?: string; content: string },
  ) =>
    withGrantRetry(() =>
      invoke<CustomPromptEntry>("prompts_create", { path, scope, ...input }),
    ),
  /** Partial update keyed by the entry's current file path. */
  updatePrompt: (
    path: string,
    promptPath: string,
    updates: { name?: string; description?: string; argumentHint?: string; content?: string },
  ) =>
    withGrantRetry(() =>
      invoke<CustomPromptEntry>("prompts_update", { path, promptPath, updates }),
    ),
  deletePrompt: (path: string, promptPath: string) =>
    withGrantRetry(() => invoke<boolean>("prompts_delete", { path, promptPath })),
  /** Move a prompt file between the workspace and global directories. */
  movePrompt: (path: string, promptPath: string, scope: PromptScope) =>
    withGrantRetry(() =>
      invoke<CustomPromptEntry>("prompts_move", { path, promptPath, scope }),
    ),
  /** Absolute prompts directories for a workspace root (settings display). */
  promptsDirs: (path: string) => invoke<PromptDirs>("prompts_dirs", { path }),
  // granted directories (desktop-only commands; the settings list hides on web)
  listGrantedRoots: () => invoke<string[]>("list_granted_roots"),
  /** Directory a grant for `path` would cover (path itself when a dir, else
   * its parent) — the grant card shows this before the user approves. */
  grantScope: (path: string) => invoke<string>("grant_scope", { path }),
  /** Persist a user-approved directory grant; subsequent claude launches
   * receive it as --add-dir. */
  grantRoot: (path: string) => invoke<void>("grant_root", { path }),
  /** Answer a pending AskUserQuestion card (claude control protocol).
   * `answers` maps each question's text to the chosen label(s); null = the
   * user skipped the question. Routed by run id (falls back to session id). */
  answerQuestion: (
    sessionId: string,
    requestId: string,
    answers: Record<string, string | string[]> | null,
  ) => invoke<void>("answer_question", { sessionId, requestId, answers }),
  /** Stop one sub-agent or background command; the conversation goes on. Its
   *  end arrives as a `task` event. */
  stopTask: (runId: string, taskId: string) =>
    invoke<void>("stop_task", { runId, taskId }),
  /** The end (8 KiB) of what a background command wrote (`hasOutput`). */
  taskOutput: (runId: string, taskId: string) =>
    invoke<string>("task_output", { runId, taskId }),
  /** Hand a message to the running turn without stopping it (Claude Code).
   *  Resolves once written; the `steered` event with `messageId` (a UUID) says
   *  when the model has read it. */
  steerSession: (args: {
    engine: string;
    workspacePath: string;
    sessionId: string;
    messageId: string;
    prompt: string;
    imagePaths: string[];
  }) => invoke<void>("steer_session", args),
  /** Submit a plan review decision (approve / request_changes / defer).
   *  Resubmitting the same revision returns conflict with the current state
   *  and does not execute twice. */
  respondPlanReview: (
    planId: string,
    expectedRevision: number,
    decision: PlanReviewDecision,
    feedback?: string,
  ) =>
    invoke<PlanRespondOutcome>("respond_plan_review", {
      planId,
      expectedRevision,
      decision,
      feedback: feedback ?? null,
    }),
  /** On startup, restore plans still waiting for the user. */
  listPendingPlanReviews: () => invoke<PlanReview[]>("list_pending_plan_reviews"),
  /** A session's plan review history (loaded by the history view after a restart;
   *  deduplicated by planId/revision). */
  listPlanReviews: (engine: string, sessionId: string) =>
    invoke<PlanReview[]>("list_plan_reviews", { engine, sessionId }),
  revokeGrantedRoot: (path: string) => invoke<void>("revoke_granted_root", { path }),
  // git
  gitStatus: (path: string) => invoke<GitStatus>("git_status", { path }),
  gitRepositorySummaries: (paths: string[]) =>
    invoke<RepositorySummary[]>("git_repository_summaries", { paths }),
  /** Open and recently closed issues of the workspace's GitHub `origin`, with
   *  the gh login if allowed: `pages` pages of 100 open issues (default 3, at
   *  most 20). Errors are `github.err.*` codes. */
  gitGithubIssues: (path: string, pages?: number) =>
    invoke<GithubIssues>("git_github_issues", { path, pages: pages ?? null }),
  /** Issues GitHub's search finds in the repository for `text` (`#12` reads
   *  issue 12), also ones the board did not load. Needs the gh login; read
   *  only when the user asks. */
  gitGithubIssueSearch: (path: string, text: string) =>
    invoke<GithubIssue[]>("git_github_issue_search", { path, text }),
  /** Open pull requests and issues that concern the user, in every repository
   *  their gh login sees. Desktop only; `github.err.needs_gh` without it. */
  gitGithubMine: () => invoke<GithubMine>("git_github_mine"),
  /** One issue's description and comments, read when the user opens it. */
  gitGithubIssue: (path: string, number: number) =>
    invoke<GithubIssueDetail>("git_github_issue", { path, number }),
  /** Writes as the user through the gh login; desktop only. */
  gitGithubIssueCreate: (path: string, issue: GithubNewIssue) =>
    invoke<GithubCreatedIssue>("git_github_issue_create", { path, issue }),
  gitGithubIssueUpdate: (path: string, number: number, update: GithubIssueUpdate) =>
    invoke<void>("git_github_issue_update", { path, number, update }),
  gitGithubIssueComment: (path: string, number: number, body: string) =>
    invoke<void>("git_github_issue_comment", { path, number, body }),
  gitGithubIssueRelation: (path: string, number: number, change: GithubRelationChange) =>
    invoke<void>("git_github_issue_relation", { path, number, change }),
  /** Labels, issue types and people the issue dialog can choose from. */
  gitGithubChoices: (path: string) => invoke<GithubChoices>("git_github_choices", { path }),
  /** The user's repositories, the last used first; needs the gh login. */
  githubRepos: () => invoke<GithubRepo[]>("github_repos"),
  /** Copies a repository into `folder`/`name` and answers with its path. */
  cloneProject: (id: string, url: string, folder: string, name: string) => invoke<string>("project_clone", { id, url, folder, name }),
  cancelCloneProject: (id: string) => invoke<boolean>("project_clone_cancel", { id }),
  /** Tracker through the GitHub CLI's login, desktop only. `set(true)` only
   *  after the user agreed in the dialog that shows `command` and `host`. */
  ghLoginGet: () => invoke<GhLogin>("gh_login_get"),
  ghLoginSet: (enabled: boolean) => invoke<void>("gh_login_set", { enabled }),
  /** Owner avatars for sidebar rows (GitHub `origin` remote → login). */
  gitWorkspaceOwners: (paths: string[]) =>
    invoke<WorkspaceOwner[]>("git_workspace_owners", { paths }),
  /** GitHub avatar of an owner login as a `data:` URL, downloaded once into
   *  ~/.kitsubi/cache/avatars and served from there afterwards; null when the
   *  login has none or the download failed. */
  gitWorkspaceAvatar: (login: string, size: number) =>
    invoke<string | null>("git_workspace_avatar", { login, size }),
  gitFileColors: (path: string, files: string[]) =>
    invoke<Record<string, FileTreeColor>>("git_file_colors", { path, files }),
  gitTreeStatus: (levels: GitTreeLevel[]) =>
    invoke<GitTreeStatus>("git_tree_status", { levels }),
  /** `context`: unchanged lines around each change, 3 when absent. */
  gitDiff: (path: string, file: string, staged: boolean, context?: number) =>
    invoke<string>("git_diff", { path, file, staged, context }),
  /** Image files diff as bytes, not patch text. */
  gitDiffImages: (path: string, file: string, staged: boolean) =>
    invoke<GitImageDiff>("git_diff_images", { path, file, staged }),
  gitStage: (path: string, files: string[]) => invoke<void>("git_stage", { path, files }),
  gitUnstage: (path: string, files: string[]) =>
    invoke<void>("git_unstage", { path, files }),
  gitDiscard: (path: string, files: string[]) =>
    invoke<void>("git_discard", { path, files }),
  gitCommit: (path: string, message: string) =>
    invoke<string>("git_commit", { path, message }),
  /** With `branch`, a branch no folder has checked out. */
  gitPush: (path: string, branch?: string) => invoke<void>("git_push", { path, branch }),
  /** With `branch`, a branch no folder has checked out: it only moves forward. */
  gitPull: (path: string, branch?: string) => invoke<void>("git_pull", { path, branch }),
  gitFetch: (path: string) => invoke<void>("git_fetch", { path }),
  /** The newest commits of the current branch, or of every branch, after the
   *  first `skip`. `query` looks in messages, authors and ids. */
  gitLog: (path: string, limit: number, all: boolean, query: string, skip?: number) =>
    invoke<CommitLog>("git_log", { path, limit, all, query, skip }),
  gitCommitFiles: (path: string, id: string) =>
    invoke<CommitFiles>("git_commit_files", { path, id }),
  /** `context`: unchanged lines around each change, 3 when absent. */
  gitCommitDiff: (path: string, id: string, file: string, context?: number) =>
    invoke<string>("git_commit_diff", { path, id, file, context }),
  gitCommitImages: (path: string, id: string, file: string) =>
    invoke<GitImageDiff>("git_commit_images", { path, id, file }),
  /** A new branch from a commit, checked out. */
  gitBranchAt: (path: string, name: string, id: string) =>
    invoke<void>("git_branch_at", { path, name, id }),
  /** A new branch from a commit; the folder stays on its own. */
  gitAddBranch: (path: string, name: string, id: string) =>
    invoke<void>("git_add_branch", { path, name, id }),
  gitDeleteBranch: (path: string, name: string) => invoke<void>("git_delete_branch", { path, name }),
  /** A new commit that undoes another one. */
  gitRevert: (path: string, id: string) => invoke<void>("git_revert", { path, id }),
  /** The same changes of a commit, on the branch of this folder. */
  gitCherryPick: (path: string, id: string) => invoke<void>("git_cherry_pick", { path, id }),
  /** Merges what another branch has into the one of this folder. */
  gitUpdateFrom: (path: string, branch: string) => invoke<void>("git_update_from", { path, branch }),
  /** Adds what is staged to the last commit; without a message it keeps its own. */
  gitAmend: (path: string, message?: string) => invoke<void>("git_amend", { path, message }),
  /** Another message for the last commit; what is staged stays out. */
  gitReword: (path: string, message: string) => invoke<void>("git_reword", { path, message }),
  /** Moves the branch to a commit. What it had after stays staged (soft), in
   *  the files (mixed), or is thrown away with them (hard). */
  gitReset: (path: string, id: string, mode: ResetMode) => invoke<void>("git_reset", { path, id, mode }),
  /** Puts the commits of this folder's branch after another branch. */
  gitRebase: (path: string, onto: string) => invoke<void>("git_rebase", { path, onto }),
  /** Writes the last commits again, oldest first, each as its step says. */
  gitRebaseSteps: (path: string, steps: RebaseStep[]) => invoke<void>("git_rebase_steps", { path, steps }),
  gitRenameBranch: (path: string, name: string, next: string) => invoke<void>("git_rename_branch", { path, name, next }),
  gitDeleteRemoteBranch: (path: string, name: string) => invoke<void>("git_delete_remote_branch", { path, name }),
  /** With lease: refused when the remote has commits not read yet. */
  gitForcePush: (path: string) => invoke<void>("git_force_push", { path }),
  gitAddTag: (path: string, name: string, id: string) => invoke<void>("git_add_tag", { path, name, id }),
  gitDeleteTag: (path: string, name: string) => invoke<void>("git_delete_tag", { path, name }),
  gitPushTag: (path: string, name: string) => invoke<void>("git_push_tag", { path, name }),
  /** The commits that changed a file, newest first. */
  gitFileLog: (path: string, file: string) => invoke<CommitInfo[]>("git_file_log", { path, file }),
  /** Where the branch of this folder has been, newest first. */
  gitReflog: (path: string) => invoke<ReflogEntry[]>("git_reflog", { path }),
  gitStashList: (path: string) => invoke<StashEntry[]>("git_stash_list", { path }),
  /** An empty list puts everything aside. */
  gitStashSave: (path: string, message: string, files: string[]) =>
    invoke<void>("git_stash_save", { path, message, files }),
  gitStashApply: (path: string, id: string, drop: boolean) =>
    invoke<void>("git_stash_apply", { path, id, drop }),
  gitStashDrop: (path: string, id: string) => invoke<void>("git_stash_drop", { path, id }),
  /** The branch each folder is on; without one (no repository, no commit, no
   *  branch) a folder is not in the answer. */
  gitHeads: (paths: string[]) => invoke<Record<string, string>>("git_heads", { paths }),
  gitBranches: (path: string) => invoke<BranchInfo[]>("git_branches", { path }),
  gitCheckout: (path: string, branch: string) =>
    invoke<void>("git_checkout", { path, branch }),
  gitCreateBranch: (path: string, name: string) =>
    invoke<void>("git_create_branch", { path, name }),
  gitInit: (path: string) => invoke<void>("git_init", { path }),
  // git worktree (child workspaces)
  gitWorktreeList: (repoPath: string) =>
    invoke<WorktreeInfo[]>("git_worktree_list", { repoPath }),
  /** The panels may read and write that worktree until Kitsubi closes. Refused
   *  unless git lists it among those of `project` (desktop only). */
  gitLookAtWorktree: (project: string, path: string) =>
    invoke<WorktreeInfo>("git_look_at_worktree", { project, path }),
  /** Starts a background worktree creation; progress arrives on
   *  "worktree://create-progress" events keyed by creationId. The invoke
   *  promise resolves when the pipeline settles (failure also arrives as a
   *  failed-stage event). */
  gitWorktreeCreate: (creationId: string, args: WorktreeCreateArgs) =>
    invoke<void>("git_worktree_create", { creationId, args }),
  gitWorktreeCreateCancel: (creationId: string) =>
    invoke<boolean>("git_worktree_create_cancel", { creationId }),
  gitWorktreeRemove: (
    repoPath: string,
    worktreePath: string,
    branch: string | null,
    deleteBranch: boolean,
  ) =>
    invoke<WorktreeRemoveResult>("git_worktree_remove", {
      repoPath,
      worktreePath,
      branch,
      deleteBranch,
    }),
  gitBranchMerged: (repoPath: string, branch: string, base: string) =>
    invoke<boolean>("git_branch_merged", { repoPath, branch, base }),
  gitResolvePr: (
    repoPath: string,
    input: string,
    suggestedBranch: string,
    worktreePath: string,
  ) =>
    invoke<PrPreview>("git_resolve_pr", {
      repoPath,
      input,
      suggestedBranch,
      worktreePath,
    }),
  // open-app
  openWorkspaceIn: (path: string, options: { appName: string; args?: string[] }) =>
    invoke<void>("open_workspace_in", { path, app: options.appName, args: options.args ?? [] }),
  /** Launch a user-picked custom program with the workspace path as argument. */
  openCustomProgram: (executablePath: string, path: string) =>
    invoke<void>("open_custom_program", { executablePath, path }),
  /** OS icon for a program executable as a PNG data URL (null when none). */
  getProgramIcon: (executablePath: string) =>
    invoke<string | null>("get_program_icon", { executablePath }),
  revealInFileManager: (path: string) =>
    invoke<void>("reveal_in_file_manager", { path }),
  /** Local .html/.htm/.xhtml in the default web browser (desktop only: the
   *  remote web bridge would open it on the host, not for the remote user). */
  openInBrowser: (path: string) => invoke<void>("open_in_browser", { path }),
  // Publish as artifact (desktop only).
  artifactInspect: (path: string) =>
    withGrantRetry(() => invoke<ArtifactFileInfo>("artifact_inspect", { path })),
  artifactPublish: (jobId: string, path: string, asNew: boolean) =>
    invoke<ArtifactPublished>("artifact_publish", { jobId, path, asNew }),
  artifactCancel: (jobId: string) => invoke<void>("artifact_cancel", { jobId }),
  // Sign-in to Codex with the ChatGPT subscription (desktop only).
  codexAccount: () => invoke<CodexAccount>("codex_account"),
  /** null: called off. The page to open comes with `listenCodexLogin`. */
  codexLogin: (jobId: string, deviceCode: boolean) =>
    invoke<CodexAccount | null>("codex_login", { jobId, deviceCode }),
  codexLoginCancel: (jobId: string) => invoke<void>("codex_login_cancel", { jobId }),
  // Artifact list and versions (desktop only, like the preview protocol).
  artifactList: () => invoke<Artifact[]>("artifact_list"),
  /** `made`: an agent wrote the whole page in the chat. */
  artifactTrack: (path: string, session: string | null, workspace: string | null, made = false) =>
    invoke<Artifact>("artifact_track", { path, session, workspace, made }),
  /** `artifactTrack` for a page the user asked to open: offers to allow its
   *  folder when that is outside the projects. */
  artifactOpen: (path: string, session: string | null, workspace: string | null) =>
    withGrantRetry(() => invoke<Artifact>("artifact_track", { path, session, workspace })),
  /** Pages changed since `since` in the conversation's folder `root`: the
   *  pages directly in `folders` after a command, or (`deep`) one bounded
   *  search of the whole folder at the end of a turn. */
  artifactScan: (root: string, folders: string[], since: number, deep: boolean) =>
    invoke<ArtifactFound[]>("artifact_scan", { root, folders, since, deep }),
  artifactRestore: (path: string, version: number) =>
    invoke<Artifact>("artifact_restore", { path, version }),
  /** A saved version, to look at it: the file is not touched. */
  artifactVersionOpen: (path: string, version: number) =>
    invoke<PreviewTarget>("artifact_version_open", { path, version }),
  artifactForget: (path: string) => invoke<void>("artifact_forget", { path }),
  // metrics
  appMetrics: () => invoke<AppMetrics>("app_metrics"),
  performanceDiagnostics: () => invoke<NativePerformanceDiagnostics>("performance_diagnostics"),
  performanceDiagnosticsEnabled: () => invoke<boolean>("performance_diagnostics_enabled"),
  performanceDiagnosticsSetEnabled: (enabled: boolean) => invoke<boolean>("performance_diagnostics_set_enabled", { enabled }),
  // web access (start/stop are desktop-only; the bridge answers status too)
  webAccessStart: () => invoke<WebAccessInfo>("web_access_start"),
  webAccessStop: () => invoke<void>("web_access_stop"),
  webAccessStatus: () => invoke<WebAccessInfo | null>("web_access_status"),
  webAccessBindOptions: () => invoke<WebAccessBindOptions>("web_access_bind_options"),
  webAccessRotateToken: () => invoke<string>("web_access_rotate_token"),
  mcpServerStatus: () => invoke<McpServerInfo>("mcp_server_status"),
  mcpServerSetEnabled: (enabled: boolean) =>
    invoke<McpServerInfo>("mcp_server_set_enabled", { enabled }),
  mcpServerRotateToken: () => invoke<McpServerInfo>("mcp_server_rotate_token"),
  /** Answers an `mcp-server://request` the desktop window handled. */
  mcpServerReply: (requestId: string, result: unknown, error: string | null) =>
    invoke<void>("mcp_server_reply", { requestId, result, error }),
  // DeepSeek Harness local host (dsh web --host H --port P)
  dshHostStatus: () => invoke<DshHostStatus>("dsh_host_status"),
  dshHostStart: () => invoke<DshHostStatus>("dsh_host_start"),
  dshHostStop: () => invoke<{ ok: boolean }>("dsh_host_stop"),
  // managed-CLI lifecycle (CLI Management header: version probe + install/update)
  cliVersionStatus: (engine: string) =>
    invoke<CliVersionStatus>("cli_version_status", { engine }),
  cliUpdatePlan: (engine: string) =>
    invoke<CliUpdatePlan>("cli_update_plan", { engine }),
  cliUpdate: (engine: string, runId: string) =>
    invoke<{ ok: boolean; version: string | null }>("cli_update", { engine, runId }),
};

export interface GithubRepo {
  owner: string;
  name: string;
  description?: string | null;
  private?: boolean;
  /** When it last changed, as GitHub writes it (ISO). */
  updatedAt?: string | null;
}

export interface GhLogin {
  /** The user allowed Thock to use the `gh` login. */
  enabled: boolean;
  /** `gh` is installed; says nothing about its login state. */
  available: boolean;
  /** What runs to get the token, e.g. `gh auth token --hostname github.com`. */
  command: string;
  /** The only host the token is sent to. */
  host: string;
}

export interface GithubIssue {
  number: number;
  title: string;
  url: string;
  closed: boolean;
  labels: Array<{ name: string; color: string }>;
  assignees: string[];
  comments: number;
  updatedAt: string;
  /** Parent issue in the same repository (GitHub sub-issues). */
  parent: number | null;
  /** Issues of the same repository this one is blocked by. */
  blockedBy: number[];
  subTotal: number;
  subDone: number;
  /** GitHub issue type (Bug, Feature, Task…) when the owner uses them. */
  issueType: string | null;
  createdAt: string;
}
export interface GithubIssues {
  repo: string;
  issues: GithubIssue[];
  /** Parent, sub-issues and dependencies were read (needs a GitHub login). */
  relations: boolean;
  /** Open issues the repository has, when GitHub says (with the login). */
  openTotal: number | null;
  /** Some open issues were not read: only the most recently updated are here. */
  openPartial: boolean;
  /** Asking for more pages would read more open issues. */
  openMore: boolean;
}
/** What a pull request waits for, the most pressing thing only. */
export type GithubPullState =
  | "asksReview"
  | "checksFailed"
  | "changesRequested"
  | "draft"
  | "approved"
  | "checksRunning"
  | "open";
export interface GithubMyIssue {
  /** `owner/repo`. */
  repo: string;
  number: number;
  title: string;
  url: string;
  updatedAt: string;
}
export interface GithubMyPull extends GithubMyIssue {
  state: GithubPullState;
}
export interface GithubMyList<T> {
  /** The most recently updated first. */
  items: T[];
  /** GitHub has more than these, or kept some back. */
  partial: boolean;
}
export interface GithubMine {
  pulls: GithubMyList<GithubMyPull>;
  issues: GithubMyList<GithubMyIssue>;
}
export interface GithubIssueComment {
  author: string;
  body: string;
  createdAt: string;
}
/** What the issue dialog may change; absent fields stay as they are. */
export interface GithubIssueUpdate {
  title?: string;
  body?: string;
  state?: "open" | "closed";
  /** The full new set of label names. */
  labels?: string[];
  /** The full new set of logins. */
  assignees?: string[];
  /** GitHub issue type by name; "" removes it. */
  issueType?: string;
}
export interface GithubNewIssue {
  title: string;
  body: string;
  labels: string[];
  assignees: string[];
  issueType: string | null;
  parent: number | null;
  blockedBy: number[];
}
export interface GithubCreatedIssue {
  number: number;
  /** False when the issue exists but its parent or a dependency was refused. */
  linked: boolean;
}
/** `other` is an issue number of the same repository. */
export interface GithubRelationChange {
  kind: "setParent" | "removeParent" | "addBlocker" | "removeBlocker";
  other: number;
}
export interface GithubChoices {
  labels: { name: string; color: string }[];
  /** Empty when the owner does not use issue types. */
  types: string[];
  people: string[];
}
export interface GithubIssueDetail {
  number: number;
  author: string;
  createdAt: string;
  /** Markdown as written on GitHub. */
  body: string;
  comments: GithubIssueComment[];
}
