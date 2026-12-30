import { listen, listenHere } from "./transport";
import type { UnlistenFn } from "@tauri-apps/api/event";
import type { SiteViewNewTab, SiteViewState } from "./ipc";
import { performanceRecorder } from "./performance-diagnostics";

export interface EngineEventPayload {
  runId: string;
  sessionId: string | null;
  engine: string;
  seq: number;
  kind:
    | "delta"
    | "thinking"
    | "message"
    | "session"
    | "usage"
    | "error"
    | "warn"
    | "retry"
    | "compaction"
    | "permission_denied"
    | "question"
    | "question_settled"
    | "plan_draft"
    | "plan_review"
    | "plan_review_settled"
    | "done"
    | "model"
    | "effort"
    | "launch"
    | "served"
    /** The CLI opened a follow-up turn on its own after `done` (a background
     *  task finished): reopen the settled run. Carries no data. */
    | "turn_resumed"
    /** The model has read a message sent while it was working: `{id}`. */
    | "steered"
    /** The model has read something nobody typed: `ArrivalPayload`. */
    | "arrival"
    /** Plan limits the CLI reported (#7): account-wide, keyed on data.engine. */
    | "rate_limits"
    /** The next piece of an HTML page the model is still writing (#102):
     *  `{path, text, toolCallId?}`, text decoded. Engines that cannot stream
     *  a call's input never send it. */
    | "file_draft"
    /** A sub-agent or background command changed: `TaskPatch`. Not a
     *  transcript row; it can arrive after `done`. */
    | "task"
    /** What a sub-agent wrote, called or got back: `TaskStepPayload`. */
    | "task_step";
  data: unknown;
  /** Emit-side timestamp (Unix ms), stamped in TurnState::push. Absent from
   *  payloads produced before SDK 0.3.8. */
  ts?: number;
  /** Host-measured generation window (ms) for `usage`/`done` reports: the
   *  model's actual stream span (first delta / message_start → message_stop
   *  / usage), with tool execution and idle time excluded. Absent when the
   *  report could not be timed; consumers fall back to report-to-report
   *  timing. Since SDK 0.3.15. */
  genMs?: number;
}

/** Data of an `arrival` event: the end of a task, or a message of another
 *  chat. History rows carry the same in `args`, `text` and `ts`. */
export interface ArrivalPayload {
  kind: "chat" | "agent" | "agent_message" | "command" | "monitor" | "other";
  /** The task it tells about. */
  id?: string;
  /** Name of the chat, or what the task was started for. */
  name?: string;
  status?: "completed" | "failed" | "stopped";
  /** Exit code of a command. */
  code?: number;
  /** One of the two announcements of the same end. */
  half?: "report" | "end";
  /** The whole message; for a command, the last lines it printed. */
  text: string;
  ts?: string | null;
}

/** Data of a `task` event: an absent field is unchanged. */
export interface TaskPatch {
  id: string;
  /** The tool call that started it. */
  toolCallId?: string;
  /** The task (sub-agent) it was started by; absent: the conversation. */
  parentId?: string;
  type?: "agent" | "shell" | "other";
  label?: string;
  agentType?: string;
  prompt?: string;
  background?: boolean;
  status?: "running" | "completed" | "failed" | "stopped";
  /** What it is doing now. */
  activity?: string;
  tokens?: number;
  toolUses?: number;
  durationMs?: number;
  summary?: string;
  /** Model its own messages report. */
  model?: string;
  /** Unix milliseconds. */
  startedAt?: number;
  /** `ipc.taskOutput` has something to read. Never set for a sub-agent: its
   *  file is a raw transcript, its content arrives as `task_step`. */
  hasOutput?: boolean;
}

export type TaskStep =
  | { type: "text" | "thinking"; text: string }
  | { type: "tool"; id: string; name: string; path?: string; args?: unknown };

/** Data of a `task_step` event. `toolCallId` is the call that started the
 *  sub-agent; `result.id` the `step.id` of its own call. Long texts are cut. */
export type TaskStepPayload =
  | { toolCallId: string; step: TaskStep; result?: undefined }
  | {
      toolCallId: string;
      step?: undefined;
      result: { id: string; output: unknown; isError: boolean };
    };

/** Batched engine events arrive as an array under a single event name. */
export function listenEngineEvents(
  cb: (events: EngineEventPayload[]) => void,
): Promise<UnlistenFn> {
  return listen<EngineEventPayload[]>("engine://event", (event) => {
    if (!performanceRecorder.isEnabled()) { cb(event.payload); return; }
    const startedAt = performance.now();
    performanceRecorder.count("engineEvents", event.payload.length);
    for (const item of event.payload) {
      if (item.kind === "delta" || item.kind === "thinking") performanceRecorder.count("textEvents", 1);
      if (item.kind === "message" && item.data && typeof item.data === "object" && "role" in item.data &&
        (item.data.role === "tool" || item.data.role === "tool_result")) performanceRecorder.count("toolEvents", 1);
    }
    try { cb(event.payload); }
    finally { performanceRecorder.duration("engineBatch", performance.now() - startedAt); }
  });
}

export function listenSessionsChanged(cb: () => void): Promise<UnlistenFn> {
  return listen("sessions://changed", () => cb());
}

export interface ScanProgress {
  done: number;
  total: number;
  /** True on the last event of a scan run. */
  finished: boolean;
}

/** App settings were persisted (any page, any surface, any rotation). */
export function listenSettingsChanged(cb: () => void): Promise<UnlistenFn> {
  return listen("settings://changed", () => cb());
}

/** History-scan progress, throttled by the scanner (~50 updates per run). */
export function listenScanProgress(cb: (p: ScanProgress) => void): Promise<UnlistenFn> {
  return listen<ScanProgress>("scan://progress", (e) => cb(e.payload));
}
export interface TerminalOutputPayload {
  id: string;
  data: string;
  /** The shell ended by itself; nothing more comes from this session. */
  exited?: boolean;
}

/** Batched PTY output: arrays of chunks flushed at 32ms / 64KB by the sink. */
export function listenTerminalOutput(
  cb: (chunks: TerminalOutputPayload[]) => void,
): Promise<UnlistenFn> {
  return listen<TerminalOutputPayload[]>("terminal://output", (e) => cb(e.payload));
}
export type ArtifactStage = "waiting" | "starting" | "reading" | "publishing";

/** Progress of one "Publish as artifact" run. */
export function listenArtifactProgress(
  cb: (event: { jobId: string; stage: ArtifactStage }) => void,
): Promise<UnlistenFn> {
  return listen<{ jobId: string; stage: ArtifactStage }>("artifact://progress", (e) =>
    cb(e.payload),
  );
}

/** Where to complete a sign-in to Codex (codex_login.rs). */
export interface CodexLoginPrompt {
  jobId: string;
  url: string;
  /** To type on that page; only with a device code. */
  code: string | null;
}
export function listenCodexLogin(cb: (prompt: CodexLoginPrompt) => void): Promise<UnlistenFn> {
  return listenHere<CodexLoginPrompt>("codex://login", (e) => cb(e.payload));
}

/** An agent published this file on claude.ai (app_link.rs). */
export function listenArtifactPublished(cb: (path: string) => void): Promise<UnlistenFn> {
  return listen<string>("artifact://published", (e) => cb(e.payload));
}

/** What the pages of the web in the Browser panel are doing (site_view.rs). */
export function listenSiteView(cb: (state: SiteViewState) => void): Promise<UnlistenFn> {
  return listen<SiteViewState>("site-view://changed", (e) => cb(e.payload));
}

/** A page of the Browser panel asked for a new tab. */
export function listenSiteNewTab(cb: (tab: SiteViewNewTab) => void): Promise<UnlistenFn> {
  return listen<SiteViewNewTab>("site-view://new-tab", (e) => cb(e.payload));
}

export interface CliUpdateProgress {
  /** Scopes events to one confirmed run; other runs are ignored. */
  runId: string;
  engine: string;
  phase: "started" | "stdout" | "stderr" | "finished";
  /** Output line for stdout/stderr phases (clipped to 1000 chars). */
  line: string | null;
  /** Exit status on the finished phase. */
  exitOk: boolean | null;
}

/** One-click CLI install/update progress: batched arrays, 32ms / 64KB. */
export function listenCliUpdateProgress(
  cb: (events: CliUpdateProgress[]) => void,
): Promise<UnlistenFn> {
  return listen<CliUpdateProgress[]>("cli://update-progress", (e) => cb(e.payload));
}
