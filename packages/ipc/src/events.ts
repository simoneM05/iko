import { listen } from "./transport";
import type { UnlistenFn } from "@tauri-apps/api/event";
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
    /** Plan limits the CLI reported (#7): account-wide, keyed on data.engine. */
    | "rate_limits"
    /** The next piece of an HTML page the model is still writing (#102):
     *  `{path, text, toolCallId?}`, text decoded. Engines that cannot stream
     *  a call's input never send it. */
    | "file_draft";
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
export type ArtifactStage = "starting" | "reading" | "publishing";

/** Progress of one "Publish as artifact" run. */
export function listenArtifactProgress(
  cb: (event: { jobId: string; stage: ArtifactStage }) => void,
): Promise<UnlistenFn> {
  return listen<{ jobId: string; stage: ArtifactStage }>("artifact://progress", (e) =>
    cb(e.payload),
  );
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
