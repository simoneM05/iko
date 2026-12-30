import { ARRIVAL_ROLE } from "../arrivals";
import { rememberFork } from "../fork-origin";
import { ownerWorkspacePath } from "../session-owner";
import { normalizeOmpServiceTier } from "@thock/ipc/omp-service-tier";
import {
  AGENT_STATUS_ROLE,
  ipc,
  type EngineInfo,
  type Message,
  type SessionMeta,
  type SessionPage,
  type Workspace,
} from "@thock/ipc";
import type { EffortLevel } from "../../../components/application/ai-chat/cli-menu";
import { listenEngineEvents, listenSessionsChanged } from "@thock/ipc/events";
import { errorText } from "@thock/ipc/errors";
import { writeStored } from "@thock/ipc/storage";
import { subscribeTauriEvent } from "@thock/ipc/hooks/use-tauri-event";
import {
  CLI_CONFIG_CHANGED_EVENT,
  engineCurrents,
} from "@thock/workbench/features/settings/providers";
import {
  ENGINE_PREF_KEY,
  dedupeTabs,
  persistActiveTab,
  persistTabs,
  readPersistedActive,
  readPersistedTabs,
  sameTab,
  sessionKey,
  type ActiveSession,
} from "./persistence";
import { applyStreamParts, drainPending, EMPTY_SESSION, patchSession, sameToolValue } from "./stream";
import { handleEngineEvents, upsertSessionMetaInto } from "./engine-events";
import { setSingleUse } from "../single-use";
import { setChatColor } from "../chat-color";
import { forgetChatInOrders } from "../chat-order";
import {
  mergePlanReviewHistory,
  planReviewsIn,
  updatePendingPlanReviews,
  withoutPendingPlanReviews,
} from "./plan-review";
import { dropComposerState } from "./attachments";
import { idleChats } from "./idle-chats";
import { readUiPrefs } from "@thock/ui/kit/ui-prefs";
import i18n from "@thock/i18n";
import {
  preserveUnscannedSessions,
  visibleSessions,
} from "./session-utils";
import type { ChatStore } from "./types";
import type { LoadHistoryPage, StoreGet, StoreSet } from "./context";
import {
  agentState,
  deriveAgentTaskSteps,
  dispatchRefsFromArgs,
  isCompleteJobsRoster,
  type AgentTaskStepState,
} from "../components/agent-task-steps";

// Match the Windows host paths even when the UI runs in a remote browser.
function windowsAgyWorkspace(tab: ActiveSession, sessions: SessionMeta[]) {
  if (tab.engine !== "agy" || !tab.sessionId || !/^[a-z]:[\\/]/i.test(tab.workspacePath)) {
    return tab.workspacePath;
  }
  const indexed = sessions.find(
    (row) => row.engine === "agy" && row.sessionId === tab.sessionId,
  );
  return indexed?.filePath && /^[a-z]:[\\/]/i.test(indexed.workspacePath)
    ? indexed.workspacePath
    : tab.workspacePath;
}

function syncWindowsAgyTab(tab: ActiveSession, sessions: SessionMeta[]): ActiveSession {
  const workspacePath = windowsAgyWorkspace(tab, sessions);
  return workspacePath === tab.workspacePath ? tab : { ...tab, workspacePath };
}

function omitKey(rec: Record<string, boolean>, key: string) {
  const next = { ...rec };
  delete next[key];
  return next;
}

function archivedKeyMap(sessions: SessionMeta[]): Record<string, true> {
  return Object.fromEntries(
    sessions.map((session) => [
      sessionKey(session.engine, session.sessionId, session.workspacePath),
      true as const,
    ]),
  );
}

// Refresh can return the same archive list repeatedly. Only new removals
// invalidate outstanding callbacks, otherwise polling would exhaust the log.
function dropArchivedAttachments(s: ChatStore, archived: Record<string, true>) {
  const removed = Object.keys(archived).filter(
    (key) => !s.archivedSessionKeys[key] || s.composerAttachments[key],
  );
  return removed.length ? dropComposerState(s, removed) : {};
}

function withoutArchived(
  sessions: SessionMeta[],
  archived: Record<string, true>,
): SessionMeta[] {
  return sessions.filter(
    (session) =>
      !archived[sessionKey(session.engine, session.sessionId, session.workspacePath)],
  );
}

const SUBAGENT_STATUS_RETRY_DELAYS_MS = [2_000, 10_000, 30_000] as const;
const SUBAGENT_STATUS_PAGE_SIZE = 100;
/** After the backoff, keep polling at the capped interval for roughly ten
 *  minutes: a job whose completion never reaches the transcript (killed
 *  task, crashed engine) must not keep this tab reading forever. */
const SUBAGENT_STATUS_MAX_RETRIES = 20;
/** Only the pi-family extractor turns async completions into status rows. */
const SUBAGENT_STATUS_ENGINES: Record<string, true> = { pi: true, omp: true };
/** A hung page read would otherwise hold `task.promise`
 *  forever and freeze every later refresh for this session. */
const SUBAGENT_STATUS_READ_TIMEOUT_MS = 60_000;
const SUBAGENT_STATUS_BUCKETS = ["jobs", "peers", "progress"] as const;

function withStatusReadTimeout<T>(read: Promise<T>, ms: number): Promise<T> {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const timer = window.setTimeout(
    () => reject(new Error("subagent status read timed out")),
    ms,
  );
  read.then(
    (value) => {
      window.clearTimeout(timer);
      resolve(value);
    },
    (error) => {
      window.clearTimeout(timer);
      reject(error);
    },
  );
  return promise;
}
type StatusJob = { id: string; state: AgentTaskStepState };
/** What an appended row was read from, before any job was filtered out:
 *  re-reads must be deduplicated against the source, not against what the
 *  display happened to keep. */
type StatusRowSource = {
  seq: number;
  signature: string | null;
  jobs: StatusJob[];
};
// Appending rows changes their local seq, not their transcript identity/order.
const statusRowSources = new WeakMap<Message, StatusRowSource>();
// Rows parsed from a transcript carry the engine host's clock; rows appended
// from the live event stream carry this machine's. The two clocks are not
// comparable (the engine host can run minutes behind after a suspend), so
// supersede checks only trust timestamps from transcript rows.
const transcriptRows = new WeakSet<Message>();

function markTranscriptRows(rows: Message[]): void {
  for (const row of rows) transcriptRows.add(row);
}

function pendingControl(row: Message): boolean {
  return row.question?.status === "pending" || (row.grant?.status === "pending" && !!row.path);
}

/** Keep the original callback identity even when history occupies its seq. */
function appendAfterHistory(history: Message[], rows: Message[]): Message[] {
  if (!rows.length) return history;
  let seq = history.at(-1)?.seq ?? 0;
  return [...history, ...rows.map((row) => {
    seq = Math.max(seq + 1, row.seq);
    if (seq === row.seq) return row;
    return pendingControl(row)
      ? { ...row, seq, actionSeq: row.actionSeq ?? row.seq }
      : { ...row, seq };
  })];
}

function matchesTranscriptRow(saved: Message, incoming: Message): boolean {
  if (saved.role !== incoming.role || saved.text !== incoming.text) return false;
  if (saved.role === "tool") {
    if (saved.toolCallId && incoming.toolCallId) return saved.toolCallId === incoming.toolCallId;
    return (saved.path ?? null) === (incoming.path ?? null) && sameToolValue(saved.args, incoming.args)
      && (saved.result === undefined || incoming.result === undefined || sameToolValue(saved.result, incoming.result));
  }
  return saved.role === "assistant" || saved.role === "thinking" || saved.role === ARRIVAL_ROLE ||
    (saved.role === "user" && sameToolValue(saved.images, incoming.images));
}

/** The transcript may already include the beginning of a turn observed while
 * its first page was in flight. Compare only a contiguous suffix/prefix, never
 * unrelated equal rows elsewhere in history. Local seq and host clocks differ. */
function mergeFirstPage(history: Message[], live: Message[], priorCount: number): Message[] {
  // An evicted window can still contain the tail of a completed run. Only
  // controls and plans survive from that window; preserve all new arrivals.
  const tail = live.filter((m, i) => i >= priorCount || m.planReview || pendingControl(m));
  const incoming = tail.filter(m => !m.planReview && !m.question && !m.grant);
  let overlap = Math.min(history.length, incoming.length);
  for (; overlap > 0; overlap--) {
    const start = history.length - overlap;
    let i = 0;
    while (i < overlap && matchesTranscriptRow(history[start + i], incoming[i])) i++;
    if (i === overlap) break;
  }
  if (!overlap) return appendAfterHistory(history, tail);
  let index = history.length - overlap;
  const merged = tail.map(row => {
    if (row.planReview || row.question || row.grant || index === history.length) return row;
    // Keep runtime-only fields (live segments, tool ids) for future patches.
    const saved = history[index++];
    return { ...saved, ...row, seq: saved.seq };
  });
  return appendAfterHistory(history.slice(0, -overlap), merged);
}

/** Whether the transcript has the last thing seen live. */
function hasLastRow(history: Message[], live: Message[]): boolean {
  const last = live.findLast((row) => row.role === "user" || row.role === "assistant" || row.role === "tool");
  return !last || history.some((saved) => matchesTranscriptRow(saved, last));
}

type StatusRefreshTask = {
  retriesScheduled: number;
  /** Retry attempts since the last `done` / `error` / tab revisit; unlike
   *  `retriesScheduled` this is not capped by the delay table. */
  retriesTotal: number;
  timer: number | null;
  promise: Promise<void> | null;
  cancelled: boolean;
  refreshAfterCancel: boolean;
  /** An arm that arrived while a cancelled read still held the slot; the
   *  backoff is re-scheduled once that read settles. */
  pendingArm: boolean;
};

function recordValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function statusJobId(value: unknown): string | undefined {
  const entry = recordValue(value);
  if (!entry || agentState(entry.status) === undefined) return undefined;
  const id = typeof entry.id === "string" ? entry.id.trim() : "";
  // `agentId` is the real agent identity; `jobId` may carry a collision
  // suffix on the background handle (the backend also normalizes this).
  const agentId = typeof entry.agentId === "string" ? entry.agentId.trim() : "";
  const jobId = typeof entry.jobId === "string" ? entry.jobId.trim() : "";
  return id || agentId || jobId || undefined;
}

/** The ids and states one message asserts for its jobs. A roster row also
 *  asserts that an absent active job has ended, so callers that need that
 *  semantics must check `isCompleteJobsRoster` themselves. */
function statusJobEntries(message: Message): StatusJob[] {
  if (message.role !== "tool" && message.role !== AGENT_STATUS_ROLE) return [];
  const details = recordValue(recordValue(message.result)?.details);
  if (!details) return [];
  const entries: StatusJob[] = [];
  for (const bucket of SUBAGENT_STATUS_BUCKETS) {
    const values = details[bucket];
    if (!Array.isArray(values)) continue;
    for (const value of values) {
      const entry = recordValue(value);
      const id = statusJobId(value);
      const state = entry ? agentState(entry.status) : undefined;
      if (id && state) entries.push({ id, state });
    }
  }
  return entries;
}

function statusJobIds(message: Message): string[] {
  return statusJobEntries(message).map((job) => job.id);
}

function isNewerTranscriptRow(message: Message, candidate: Message): boolean {
  if (message === candidate) return false;
  // Both sides sort in the transcript's sequence space: history rows keep the
  // file's seq and appended status rows carry the source seq recorded in
  // `statusRowSources`. Timestamps win when both sides have one; a live row's
  // clock is not comparable with the engine host's, and the caller gates that
  // case before trusting a time comparison.
  const timestamp = message.ts ? Date.parse(message.ts) : NaN;
  const candidateTimestamp = candidate.ts ? Date.parse(candidate.ts) : NaN;
  if (Number.isFinite(timestamp) && Number.isFinite(candidateTimestamp) && timestamp !== candidateTimestamp) {
    return timestamp > candidateTimestamp;
  }
  return (statusRowSources.get(message)?.seq ?? message.seq) >
    (statusRowSources.get(candidate)?.seq ?? candidate.seq);
}

function hasNewerJobEvidence(
  candidate: Message,
  jobId: string,
  transcript: Message[],
  sameClock: (message: Message) => boolean,
): boolean {
  // A live dispatch that follows a recorded terminal status for the same id is
  // a new run of that name; one that does not is the run the candidate
  // reports on, re-delivered live (its clock is not comparable). The store
  // appends live rows in arrival order, so the recorded row's position is the
  // only reliable "before" evidence across the two clocks. That recorded row
  // shares the candidate's clock: a candidate stamped after it reports on a
  // later run (the re-dispatch's own, with the host clock lagging), so only a
  // candidate no newer than it belongs to the run the re-dispatch replaced.
  const redispatchIndex = transcript.indexOf(candidate);
  const liveRedispatch = (dispatchRow: Message) => {
    const index = transcript.indexOf(dispatchRow);
    if (index < 0) return false;
    for (let i = 0; i < index && i < redispatchIndex; i++) {
      const row = transcript[i];
      if (row.role !== AGENT_STATUS_ROLE) continue;
      if (
        statusJobEntries(row).some((job) => job.id === jobId && job.state === "complete") &&
        !isNewerTranscriptRow(candidate, row)
      ) {
        return true;
      }
    }
    return false;
  };
  return transcript.some((message) => {
    if (!isNewerTranscriptRow(message, candidate)) return false;
    const dispatched = message.role === "tool" &&
      dispatchRefsFromArgs(message.args).some((ref) => ref.id === jobId);
    // A live row's timestamp comes from this machine, the delivery's from the
    // engine host. When the host clock runs behind, the delivery looks older
    // than the last live snapshot even though it happened after. Only a live
    // *re-dispatch* proves the candidate belongs to an earlier run of the id;
    // a live terminal snapshot agrees with the delivery's own verdict, and a
    // live "running" snapshot must not drop the terminal delivery.
    if (message.ts && candidate.ts && !sameClock(message)) {
      if (dispatched) return liveRedispatch(message);
      return statusJobEntries(message).some(
        (job) => job.id === jobId && job.state === "complete",
      );
    }
    return dispatched || statusJobIds(message).includes(jobId);
  });
}

function withoutSupersededJobs(
  message: Message,
  transcript: Message[],
  sameClock: (message: Message) => boolean,
): Message | null {
  const result = recordValue(message.result);
  const details = recordValue(result?.details);
  if (!result || !details) return null;
  // A complete roster's meaning is "every active agent not listed has ended";
  // filtering an entry out would turn it into a statement about the others.
  if (isCompleteJobsRoster(message)) return message;
  let changed = false;
  let remaining = 0;
  const nextDetails = { ...details };
  // Completion supersedes the running state, not the dispatch's authoritative
  // index -> runtime id association. History rows carry no `toolCallId`, so
  // the dispatch's own `tasks[]` args also keep that identity.
  const keepProgressIdentity = dispatchRefsFromArgs(message.args).length > 0;
  for (const bucket of SUBAGENT_STATUS_BUCKETS) {
    const values = details[bucket];
    if (!Array.isArray(values)) continue;
    const filtered: unknown[] = [];
    let bucketChanged = false;
    for (const value of values) {
      const id = statusJobId(value);
      if (id && hasNewerJobEvidence(message, id, transcript, sameClock)) {
        bucketChanged = true;
        const entry = recordValue(value);
        if (bucket === "progress" && keepProgressIdentity && typeof entry?.id === "string") {
          filtered.push({ id: entry.id, index: entry.index });
          remaining++;
        }
      } else {
        filtered.push(value);
        if (id) remaining++;
      }
    }
    if (bucketChanged) {
      changed = true;
      nextDetails[bucket] = filtered;
    }
  }
  if (!remaining) return null;
  return changed
    ? { ...message, result: { ...result, details: nextDetails } }
    : message;
}

function statusRowSignature(message: Message): string | null {
  const source = statusRowSources.get(message);
  if (source) return source.signature;
  try {
    // The timestamp is part of the identity: the same jobs at a later instant
    // are a new assertion (a re-delivery whose payload repeats an earlier one
    // must not be dropped as a duplicate).
    return JSON.stringify([message.ts, message.text, message.args ?? null, message.result ?? null]);
  } catch {
    return null;
  }
}

function freshStatusRows(
  current: Message[],
  pageMessages: Message[],
  firstSequence: number,
): Message[] {
  const transcript = [...current, ...pageMessages];
  // The page and previously appended transcript rows share the engine's
  // clock; everything else in `current` is live.
  const pageRows = new WeakSet(pageMessages);
  const sameClock = (message: Message) =>
    pageRows.has(message) || transcriptRows.has(message);
  // A tool snapshot can supersede a delivery only if its state is retained
  // too. Keep it hidden rather than adding a second visible hub/task row.
  const sourceKey = (message: Message) => JSON.stringify([
    statusRowSources.get(message)?.seq ?? message.seq,
    message.ts,
    statusRowSignature(message),
  ]);
  const currentSources = new Set(current
    .filter((message) =>
      statusRowSources.has(message) ||
      statusJobIds(message).length > 0 ||
      isCompleteJobsRoster(message))
    .map(sourceKey));
  // A delivery is identified by its timestamp, but two deliveries can land in
  // the same millisecond — including the running and the terminal snapshot of
  // one job. Coverage therefore keeps the state as well as the id, and it is
  // rebuilt from the rows' original sources: a locally filtered row must not
  // make an already-recorded job look new on the next read.
  const timestampJobs = new Map<string, Map<string, AgentTaskStepState>>();
  for (const message of current) {
    if (message.role !== AGENT_STATUS_ROLE || !message.ts) continue;
    const known = timestampJobs.get(message.ts) ?? new Map<string, AgentTaskStepState>();
    const jobs = statusRowSources.get(message)?.jobs ?? statusJobEntries(message);
    for (const job of jobs) {
      if (known.get(job.id) !== "complete") known.set(job.id, job.state);
    }
    timestampJobs.set(message.ts, known);
  }
  const signatures = new Set(
    current
      .filter((message) => message.role === AGENT_STATUS_ROLE)
      .map(statusRowSignature)
      .filter((signature): signature is string => Boolean(signature)),
  );
  const rows = pageMessages
    .filter((message) =>
      message.role === AGENT_STATUS_ROLE ||
      statusJobIds(message).length > 0 ||
      isCompleteJobsRoster(message))
    .sort((left, right) => left.seq - right.seq);
  const fresh: Message[] = [];
  let seq = firstSequence;
  for (const source of rows) {
    const signature = statusRowSignature(source);
    const key = sourceKey(source);
    if (source.role === "tool" && currentSources.has(key)) continue;
    if (signature && signatures.has(signature)) continue;
    const jobs = statusJobEntries(source);
    if (source.role === AGENT_STATUS_ROLE && source.ts && jobs.length > 0) {
      const known = timestampJobs.get(source.ts);
      if (known && jobs.every((job) => {
        const state = known.get(job.id);
        return state === "complete" || state === job.state;
      })) continue;
    }
    const message = withoutSupersededJobs(source, transcript, sameClock);
    if (!message) continue;
    const appended = { ...message, seq: seq++, role: AGENT_STATUS_ROLE, text: "" };
    transcriptRows.add(appended);
    statusRowSources.set(appended, {
      seq: statusRowSources.get(source)?.seq ?? source.seq,
      signature,
      jobs,
    });
    fresh.push(appended);
    currentSources.add(key);
    if (signature) signatures.add(signature);
    if (source.ts && jobs.length > 0) {
      const known = timestampJobs.get(source.ts) ?? new Map<string, AgentTaskStepState>();
      for (const job of jobs) {
        if (known.get(job.id) !== "complete") known.set(job.id, job.state);
      }
      timestampJobs.set(source.ts, known);
    }
  }
  return fresh;
}


function hasActiveSubagents(messages: Message[], engine: string): boolean {
  return deriveAgentTaskSteps(messages, false, engine).some(
    // `pending` covers a dispatch the current turn has not settled yet: its
    // display state may already be inferred as complete, but only a status
    // row can prove it.
    (step) => step.state === "active" || step.pending,
  );
}
/**
 * Session lifecycle: init/refresh of the session/engine catalogs, history
 * paging, and sidebar session ops (archive/delete/pin/rename).
 */

export interface SessionDeps {
  set: StoreSet;
  get: StoreGet;
  loadHistoryPage: LoadHistoryPage;
  /** Module-scope unlisteners (store.ts) init pushes into; HMR dispose runs them. */
  eventTeardowns: Array<() => void>;
  activateTab: (tab: ActiveSession | null) => void;
  removeTab: (
    engine: string,
    sessionId: string | null,
    workspacePath: string,
  ) => void;
  forgetClosedTab: (key: string) => void;
  drainQueue: (key: string) => void;
  resumeAfterLimit: (key: string, engine: string) => boolean;
  markUnseenIfBackground: (key: string) => void;
  /** Review-count hook after a turn ends (store.ts wires it to the memory module). */
  turnSettled: (key: string) => void;
}

export function createSessionActions(
  deps: SessionDeps,
): Pick<
  ChatStore,
  | "init"
  | "refreshSessions"
  | "refreshEngines"
  | "selectSession"
  | "readMissedPast"
  | "refreshSubagentStatus"
  | "cancelSubagentStatusRefresh"
  | "reloadSession"
  | "forkSession"
  | "loadEarlier"
  | "archiveSession"
  | "deleteSession"
  | "forgetArchivedSession"
  | "forgetDeletedSession"
  | "pinSession"
  | "renameSession"
> {
  const {
    set,
    get,
    loadHistoryPage,
    eventTeardowns,
    activateTab,
    removeTab,
    forgetClosedTab,
    drainQueue,
    resumeAfterLimit,
    markUnseenIfBackground,
    turnSettled,
  } = deps;
  let historyReloadId = 0;

  /** Settings › General: put away the chats nobody touched for a while, once
   *  per launch. One failure ends the round: the next launch tries again. */
  async function archiveIdleChats() {
    const days = readUiPrefs().archiveAfterDays;
    const { sessions, openTabs } = get();
    const isRunning = (s: SessionMeta) =>
      get().streamingByKey[sessionKey(s.engine, s.sessionId, s.workspacePath)] === true;
    for (const session of idleChats(sessions, days, { openTabs, isRunning }, Date.now())) {
      const key = sessionKey(session.engine, session.sessionId, session.workspacePath);
      // Opened or started while the round was going.
      if (isRunning(session) || get().openTabs.some((t) => t.sessionId === session.sessionId)) continue;
      await get().archiveSession(session);
      if (!get().archivedSessionKeys[key]) return;
    }
  }

  const ownsRead = (key: string, id: number) =>
    get().bySession[key]?.historyReadId === id && !get().archivedSessionKeys[key];

  /** The first page of a chat whose past is not here. */
  async function readPast(engine: string, sessionId: string, key: string, keepError = false) {
    const existing = get().bySession[key];
    // A follow-up can resume after its original transcript was evicted.
    // Defer the missing page until the next idle selection, so a disk
    // snapshot cannot overwrite live chunks.
    if (existing?.loading || (existing?.historyEvicted && existing.streaming)) return;
    if (existing && !existing.historyEvicted && existing.messages.length > 0) {
      void refreshSubagentStatus(key);
      return;
    }
    const reopened = get().pendingPlanReviewsByKey[key]?.find((review) => review.status === "deferred");
    const readId = ++historyReloadId;
    patchSession(set, key, {
      loading: true,
      ...(!keepError && { error: null }),
      historyReadId: readId,
      ...(reopened && { planReviewResume: `${reopened.planId}:${reopened.revision}` }),
    });
    // Fetch the plan review history in parallel: on failure silently degrade to no past plans, never block session loading.
    const plansPromise = ipc
      .listPlanReviews(engine, sessionId)
      .catch(() => null);
    try {
      const page = await loadHistoryPage(engine, sessionId, 100);
      if (!ownsRead(key, readId)) return;
      markTranscriptRows(page.messages);
      markTranscriptRows(page.subagentHistory);
      const current = get().bySession[key];
      const pending = drainPending(key);
      const liveMessages = pending
        ? applyStreamParts(current.messages, pending.parts, pending.model, pending.effort)
        : current.messages;
      patchSession(set, key, {
        messages: mergeFirstPage(page.messages, liveMessages, hasLastRow(page.messages, existing?.messages ?? []) ? existing?.messages.length ?? 0 : 0),
        historyEvicted: false,
        subagentHistory: page.subagentHistory,
        nextBefore: page.nextBefore,
        loading: false,
        // A late snapshot must not replace a newer live error or usage report.
        usage: current.usage !== (existing?.usage ?? null)
          ? current.usage
          : [...page.messages].reverse().find((m) => m.usage)?.usage ?? page.latestUsage ?? null,
      });
      armStatusRetry(key);
      // Merge plan cards after the history page is applied (deduped by planId+revision; whether an active wait point
      // can resume is guaranteed by backend state, the frontend only renders by record.status).
      const plans = await plansPromise;
      if (!ownsRead(key, readId)) return;
      set((s) => {
        const cur = s.bySession[key];
        if (!cur) return {};
        const reviews = [...(plans ?? []), ...(s.pendingPlanReviewsByKey[key] ?? [])];
        if (!reviews.length) return {};
        // History must not insert a settled card between two deltas of a
        // growing Markdown row. Both thinking and assistant can be live.
        let end = cur.messages.length;
        while (end && cur.messages[end - 1].live) end--;
        const settled = end === cur.messages.length ? cur.messages : cur.messages.slice(0, end);
        const merged = mergePlanReviewHistory(settled, reviews);
        if (!merged) return {};
        const messages = appendAfterHistory(merged, cur.messages.slice(end));
        return {
          bySession: { ...s.bySession, [key]: { ...cur, messages } },
          pendingPlanReviewsByKey: updatePendingPlanReviews(s.pendingPlanReviewsByKey, key, planReviewsIn(messages), cur.planReviewResume),
        };
      });
    } catch (error) {
      if (ownsRead(key, readId)) {
        patchSession(set, key, { loading: false, error: get().bySession[key].error ?? String(error) });
      }
    }
  }

  const statusRefreshes = new Map<string, StatusRefreshTask>();

  function createStatusTask(key: string): StatusRefreshTask {
    const task: StatusRefreshTask = {
      retriesScheduled: 0,
      retriesTotal: 0,
      timer: null,
      promise: null,
      cancelled: false,
      refreshAfterCancel: false,
      pendingArm: false,
    };
    statusRefreshes.set(key, task);
    return task;
  }

  const cancelStatusRefresh = (key: string) => {
    const task = statusRefreshes.get(key);
    if (!task) return;
    if (task.timer !== null) {
      window.clearTimeout(task.timer);
      task.timer = null;
    }
    task.cancelled = true;
    task.refreshAfterCancel = false;
    task.pendingArm = false;
    if (!task.promise) statusRefreshes.delete(key);
  };

  const runStatusRefresh = (key: string, task: StatusRefreshTask): Promise<void> => {
    if (statusRefreshes.get(key) !== task || task.cancelled) return Promise.resolve();
    if (task.promise) return task.promise;

    const request = (async () => {
      const beforeStore = get();
      const tab = beforeStore.openTabs.find(
        (item) => sessionKey(item.engine, item.sessionId, item.workspacePath) === key,
      );
      const before = beforeStore.bySession[key];
      if (
        !tab?.sessionId ||
        !before ||
        !SUBAGENT_STATUS_ENGINES[tab.engine] ||
        before.streaming ||
        beforeStore.streamingByKey[key] ||
        !hasActiveSubagents([...before.subagentHistory, ...before.messages], tab.engine)
      ) {
        cancelStatusRefresh(key);
        return;
      }

      const sessionId = tab.sessionId;
      const readPage = (beforeSeq: number | null) =>
        withStatusReadTimeout(
          loadHistoryPage(
            tab.engine,
            sessionId,
            SUBAGENT_STATUS_PAGE_SIZE,
            beforeSeq,
          ),
          SUBAGENT_STATUS_READ_TIMEOUT_MS,
        );
      // The read in flight may finish after the window moved (a stream, a
      // reload, another history page); only fold it over the exact window it
      // was requested for. A cancelled task is left untouched: `clearRequest`
      // owns its restart (or the pending arm), so clearing its flag here would
      // drop the refresh that was queued for it.
      const stillFresh = (): boolean => {
        if (statusRefreshes.get(key) !== task) return false;
        if (task.cancelled) return false;
        const store = get();
        const current = store.bySession[key];
        if (!current || current.streaming || store.streamingByKey[key]) {
          cancelStatusRefresh(key);
          return false;
        }
        if (
          !store.openTabs.some(
            (item) => sessionKey(item.engine, item.sessionId, item.workspacePath) === key,
          )
        ) {
          cancelStatusRefresh(key);
          return false;
        }
        if (current.messages !== before.messages || current.subagentHistory !== before.subagentHistory) {
          if (hasActiveSubagents([...current.subagentHistory, ...current.messages], tab.engine)) {
            scheduleStatusRetry(key, task, tab.engine);
          } else {
            cancelStatusRefresh(key);
          }
          return false;
        }
        return true;
      };
      const collectFresh = (pages: SessionPage[]): Message[] => {
        const pageRows = pages.flatMap((entry) => [...entry.subagentHistory, ...entry.messages]);
        const currentRows = [...before.subagentHistory, ...before.messages];
        // Appended rows must sort after every transcript row on screen — the
        // folded history uses the same sequence space as `messages`.
        let firstSequence = 1;
        for (const message of [...currentRows, ...pageRows]) {
          if (message.seq >= firstSequence) firstSequence = message.seq + 1;
        }
        return freshStatusRows(currentRows, pageRows, firstSequence);
      };

      try {
        // `page.messages` carries the deliveries inside the newest window and
        // `page.subagentHistory` every one before it, so this single page is
        // the whole transcript's status. Paging older never adds a delivery.
        const page = await readPage(null);
        if (!stillFresh()) return;
        const rows = collectFresh([page]);
        if (rows.length > 0) {
          patchSession(set, key, { messages: [...before.messages, ...rows] });
        }
        const current = get().bySession[key];
        if (
          current &&
          !current.streaming &&
          !get().streamingByKey[key] &&
          hasActiveSubagents([...current.subagentHistory, ...current.messages], tab.engine)
        ) {
          scheduleStatusRetry(key, task, tab.engine);
        } else {
          cancelStatusRefresh(key);
        }
      } catch {
        if (statusRefreshes.get(key) !== task || task.cancelled) return;
        const latestStore = get();
        const latest = latestStore.bySession[key];
        if (latest?.streaming || latestStore.streamingByKey[key]) {
          cancelStatusRefresh(key);
        } else if (
          latest &&
          hasActiveSubagents([...latest.subagentHistory, ...latest.messages], tab.engine)
        ) {
          scheduleStatusRetry(key, task, tab.engine);
        } else {
          cancelStatusRefresh(key);
        }
      }
    })();
    task.promise = request;
    const clearRequest = () => {
      if (statusRefreshes.get(key) !== task || task.promise !== request) return;
      task.promise = null;
      if (task.refreshAfterCancel) {
        task.refreshAfterCancel = false;
        task.cancelled = false;
        task.retriesScheduled = 0;
        task.retriesTotal = 0;
        void runStatusRefresh(key, task);
      } else if (task.pendingArm) {
        // Manual reload finished while this read was in flight: restart the
        // backoff on the reloaded window instead of leaving the poll dead.
        task.pendingArm = false;
        task.cancelled = false;
        task.retriesScheduled = 0;
        task.retriesTotal = 0;
        const engine = get().openTabs.find(
          (item) => sessionKey(item.engine, item.sessionId, item.workspacePath) === key,
        )?.engine;
        if (engine) scheduleStatusRetry(key, task, engine);
        else statusRefreshes.delete(key);
      } else if (task.cancelled || task.timer === null) {
        statusRefreshes.delete(key);
      }
    };
    void request.then(clearRequest, clearRequest);
    return request;
  };

  const scheduleStatusRetry = (
    key: string,
    task: StatusRefreshTask,
    engine: string,
  ) => {
    if (statusRefreshes.get(key) !== task || task.timer !== null) return;
    const latestStore = get();
    const latest = latestStore.bySession[key];
    if (
      !latest ||
      latest.streaming ||
      latestStore.streamingByKey[key] ||
      !latestStore.openTabs.some((tab) => sessionKey(tab.engine, tab.sessionId, tab.workspacePath) === key) ||
      !hasActiveSubagents([...latest.subagentHistory, ...latest.messages], engine)
    ) {
      cancelStatusRefresh(key);
      return;
    }
    // The transcript can settle after the engine's `done` event; keep polling
    // at the capped interval while the delegated task still appears active.
    if (task.retriesTotal >= SUBAGENT_STATUS_MAX_RETRIES) {
      cancelStatusRefresh(key);
      return;
    }
    task.retriesTotal += 1;
    const delayIndex = Math.min(
      task.retriesScheduled,
      SUBAGENT_STATUS_RETRY_DELAYS_MS.length - 1,
    );
    task.retriesScheduled = delayIndex + 1;
    const delay = SUBAGENT_STATUS_RETRY_DELAYS_MS[delayIndex];
    task.timer = window.setTimeout(() => {
      task.timer = null;
      void runStatusRefresh(key, task);
    }, delay);
  };

  const refreshSubagentStatus = (key: string): Promise<void> => {
    let task = statusRefreshes.get(key);
    if (task?.promise) {
      const activeTask = task;
      const inFlight = task.promise;
      if (!activeTask.cancelled) {
        // The turn just settled / failed: the read in flight still belongs to
        // the new signal, so restart the retry budget from here.
        activeTask.retriesScheduled = 0;
        activeTask.retriesTotal = 0;
        return inFlight;
      }
      activeTask.refreshAfterCancel = true;
      return inFlight.then(() => {
        if (statusRefreshes.get(key) === activeTask) return activeTask.promise ?? undefined;
      });
    }
    if (task?.timer !== null && task?.timer !== undefined) {
      window.clearTimeout(task.timer);
      task.timer = null;
    }
    task ??= createStatusTask(key);
    task.cancelled = false;
    // A fresh signal (turn settled, failure, tab revisit) re-arms the budget.
    task.retriesScheduled = 0;
    task.retriesTotal = 0;
    return runStatusRefresh(key, task);
  };

  /** The page just loaded is already the newest page, so reading it again
   *  right away can only return the same rows. When it still shows a running
   *  subagent, wait out the first backoff instead. */
  const armStatusRetry = (key: string): void => {
    const store = get();
    const tab = store.openTabs.find(
      (item) => sessionKey(item.engine, item.sessionId, item.workspacePath) === key,
    );
    const session = store.bySession[key];
    if (
      !tab ||
      !session ||
      !SUBAGENT_STATUS_ENGINES[tab.engine] ||
      session.streaming ||
      store.streamingByKey[key] ||
      !hasActiveSubagents([...session.subagentHistory, ...session.messages], tab.engine)
    ) {
      return;
    }
    let task = statusRefreshes.get(key);
    if (task?.timer !== null && task?.timer !== undefined) return;
    if (task?.promise) {
      // A cancelled read (manual reload took over) still holds the slot; arm
      // once it settles instead of dropping the backoff for good.
      if (task.cancelled) task.pendingArm = true;
      return;
    }
    task ??= createStatusTask(key);
    task.cancelled = false;
    task.refreshAfterCancel = false;
    task.retriesScheduled = 0;
    task.retriesTotal = 0;
    scheduleStatusRetry(key, task, tab.engine);
  };

  /** Migrate the engine pref off a CLI that is gone or disabled in
   * settings. All CLIs disabled: leave the pref alone — the composer shows
   * the "no CLI enabled" placeholder instead of a misleading fallback. */
  function ensureUsableEngine(engines: EngineInfo[]) {
    const usable = engines.filter((e) => e.enabled);
    if (usable.length === 0 || usable.some((e) => e.id === get().activeEngine))
      return;
    get().setActiveEngine(usable.find((e) => e.available)?.id ?? usable[0].id);
  }

  return {
    refreshSubagentStatus,
    cancelSubagentStatusRefresh: cancelStatusRefresh,

    init: async () => {
      if (get().initialized) return;
      set({ initialized: true });
      // Remember revisions changed live until the startup database snapshot is applied.
      let changedPlans: Set<string> | null = new Set();
      eventTeardowns.push(
        subscribeTauriEvent(() =>
          listenEngineEvents((events) => {
            if (changedPlans) {
              for (const event of events) {
                if (event.kind === "plan_review" || event.kind === "plan_review_settled") {
                  const id = (event.data as { planId?: string } | null)?.planId;
                  if (id) changedPlans.add(id);
                }
              }
            }
            handleEngineEvents(events, {
              set,
              get,
              drainQueue,
              resumeAfterLimit,
              markUnseenIfBackground,
              upsertSessionMeta: (meta) => upsertSessionMetaInto(set, meta),
              refreshSessionUsage: (k) => get().refreshSessionUsage(k),
              refreshSubagentStatus: (k) => void refreshSubagentStatus(k),
              cancelSubagentStatusRefresh: cancelStatusRefresh,
              turnSettled,
            });
          }),
        ),
        subscribeTauriEvent(() =>
          listenSessionsChanged(() => void get().refreshSessions()),
        ),
      );
      // Settings' CLI enable switch / channel edits: re-filter history and
      // picker options without a restart.
      const onCliConfigChanged = () => void get().refreshEngines();
      window.addEventListener(CLI_CONFIG_CHANGED_EVENT, onCliConfigChanged);
      eventTeardowns.push(() =>
        window.removeEventListener(CLI_CONFIG_CHANGED_EVENT, onCliConfigChanged),
      );
      const [workspaces, sessions, archivedSessions, engines, settings, pendingPlans] = await Promise.all([
        ipc.listWorkspaces().catch(() => [] as Workspace[]),
        ipc.listSessions().catch(() => [] as SessionMeta[]),
        ipc.listArchivedSessions().catch(() => [] as SessionMeta[]),
        ipc.listEngines().catch(() => [] as EngineInfo[]),
        ipc.getAppSettings().catch(() => null),
        ipc.listPendingPlanReviews().catch(() => []),
      ]);
      const archivedSessionKeys = archivedKeyMap(archivedSessions);
      const allSessions = withoutArchived(sessions, archivedSessionKeys);
      set({
        workspaces,
        workspaceDefaultEngines: settings?.workspaceDefaultEngines ?? {},
        sessions: visibleSessions(allSessions, engines),
        archivedSessionKeys,
        engines,
      });
      const available = new Set(get().sessions.map((s) => sessionKey(s.engine, s.sessionId, s.workspacePath)));
      set((s) => {
        let index = s.pendingPlanReviewsByKey;
        for (const plan of pendingPlans) {
          const key = sessionKey(plan.engine, plan.sessionId, plan.workspacePath);
          if (available.has(key) && !s.archivedSessionKeys[key] && !changedPlans?.has(plan.planId)) {
            index = updatePendingPlanReviews(index, key, [plan], null);
          }
        }
        return { pendingPlanReviewsByKey: index };
      });
      changedPlans = null;
      ensureUsableEngine(engines);
      // Restore persisted tabs; drop ones whose workspace/session is gone.
      const savedTabs = readUiPrefs().reopenTabs ? readPersistedTabs() : [];
      const syncedTabs = savedTabs.map((tab) => syncWindowsAgyTab(tab, sessions));
      const restoredTabs = dedupeTabs(syncedTabs).filter(
        (t) =>
          ownerWorkspacePath(t.workspacePath, workspaces.map((w) => w.path)) !== null &&
          (t.sessionId === null ||
            allSessions.some(
              (s) => s.engine === t.engine && s.sessionId === t.sessionId,
            )),
      );
      set({ openTabs: restoredTabs });
      const savedActive = readPersistedActive();
      const persistedActive = savedActive && syncWindowsAgyTab(savedActive, sessions);
      const activeTab =
        persistedActive &&
        restoredTabs.some((t) =>
          sameTab(
            t,
            persistedActive.engine,
            persistedActive.sessionId,
            persistedActive.workspacePath,
          ),
        )
          ? persistedActive
          : (restoredTabs[0] ?? null);
      if (syncedTabs.some((tab, index) => tab !== savedTabs[index])) {
        persistTabs(restoredTabs, activeTab);
      }
      // Hydrate the selection inputs (default models / current providers)
      // before the first activation.
      if (settings) {
        set({
          efforts: (settings.defaultEfforts ?? {}) as Record<
            string,
            EffortLevel
          >,
          ompServiceTier: normalizeOmpServiceTier(
            settings.ompOpenaiServiceTier,
          ),
          codexServiceTier: normalizeOmpServiceTier(
            settings.codexServiceTier,
          ),
          models: settings.defaultModels ?? {},
          threadLimit: settings.sidebarThreadLimit ?? 5,
          workspaceGroups: settings.workspaceGroups ?? [],
          workspaceAliases: settings.workspaceAliases ?? {},
          archivedWorkspaces: settings.archivedWorkspaces ?? [],
          sendShortcut: settings.composerSendShortcut ?? "enter",
          thinkingAutoCollapse: settings.thinkingAutoCollapse ?? true,
          wideLayout: settings.chatWideLayout ?? false,
        });
      }
      await Promise.resolve(ipc.getCliConfig?.())
        .then((config) => {
          if (config) set({ providers: engineCurrents(config) });
        })
        .catch(() => {});
      if (activeTab) activateTab(activeTab);
      void archiveIdleChats();
    },

    refreshSessions: async () => {
      const [sessions, archivedSessions] = await Promise.all([
        ipc.listSessions().catch(() => null),
        ipc.listArchivedSessions().catch(() => null),
      ]);
      if (!sessions || !archivedSessions) return;
      const archivedSessionKeys = archivedKeyMap(archivedSessions);
      const merged = withoutArchived(sessions, archivedSessionKeys);
      set((s) => {
        const visible = visibleSessions(
          withoutArchived(
            preserveUnscannedSessions(merged, s.sessions, s.bySession),
            archivedSessionKeys,
          ),
          s.engines,
        );
        const bySession = { ...s.bySession };
        const drafts = { ...s.drafts };
        const unseen = { ...s.unseen };
        const streamingByKey = { ...s.streamingByKey };
        const retryingByKey = { ...s.retryingByKey };
        for (const key of Object.keys(archivedSessionKeys)) {
          delete bySession[key];
          delete drafts[key];
          delete unseen[key];
          delete streamingByKey[key];
          delete retryingByKey[key];
        }
        for (const meta of merged) {
          const key = sessionKey(meta.engine, meta.sessionId, meta.workspacePath);
          const current = bySession[key];
          if (!current) continue;
          bySession[key] = {
            ...current,
            // Saved selectors drive the next send, not the model already running.
            activeModel: current.streaming && current.activeModel
              ? current.activeModel
              : meta.model ?? current.activeModel,
            // The launch record follows the saved selector too, but keeps
            // what the running turn sent: the engine's reported name must
            // never become the next request (#1554).
            requestedModel:
              current.streaming && current.requestedModel
                ? current.requestedModel
                : meta.model ?? current.requestedModel,
            activeEffort: meta.effort ?? current.activeEffort,
            activeProvider: meta.provider ?? current.activeProvider,
          };
        }
        const survivingTabs = s.openTabs.filter(
          (tab) =>
            tab.sessionId === null ||
            !archivedSessionKeys[sessionKey(tab.engine, tab.sessionId, tab.workspacePath)],
        );
        const syncedTabs = survivingTabs.map((tab) => syncWindowsAgyTab(tab, sessions));
        const openTabs = syncedTabs.some((tab, index) => tab !== survivingTabs[index])
          ? dedupeTabs(syncedTabs)
          : survivingTabs;
        const active =
          s.active?.sessionId &&
          archivedSessionKeys[
            sessionKey(s.active.engine, s.active.sessionId, s.active.workspacePath)
          ]
            ? (openTabs[0] ?? null)
            : s.active && syncWindowsAgyTab(s.active, sessions);
        persistTabs(openTabs, active);
        return {
          sessions: visible,
          archivedSessionKeys,
          bySession,
          pendingPlanReviewsByKey: withoutPendingPlanReviews(s.pendingPlanReviewsByKey, Object.keys(archivedSessionKeys)),
          drafts,
          unseen,
          streamingByKey,
          retryingByKey,
          ...dropArchivedAttachments(s, archivedSessionKeys),
          openTabs,
          active,
        };
      });
    },

    refreshEngines: async () => {
      const [engines, sessions, archivedSessions, config] = await Promise.all([
        ipc.listEngines().catch(() => null),
        ipc.listSessions().catch(() => null),
        ipc.listArchivedSessions().catch(() => null),
        ipc.getCliConfig?.().catch(() => null) ?? Promise.resolve(null),
      ]);
      if (!engines) return;
      set((s) => {
        const keys = archivedSessions
          ? archivedKeyMap(archivedSessions)
          : s.archivedSessionKeys;
        return {
          engines,
          archivedSessionKeys: keys,
          ...dropArchivedAttachments(s, keys),
          pendingPlanReviewsByKey: withoutPendingPlanReviews(s.pendingPlanReviewsByKey, Object.keys(keys)),
          ...(sessions
            ? {
                sessions: visibleSessions(
                  withoutArchived(
                    preserveUnscannedSessions(
                      sessions,
                      s.sessions,
                      s.bySession,
                    ),
                    keys,
                  ),
                  engines,
                ),
              }
            : {}),
          ...(config ? { providers: engineCurrents(config) } : {}),
        };
      });
      ensureUsableEngine(engines);
    },

    selectSession: async (engine, sessionId, requestedWorkspace) => {
      const workspacePath = windowsAgyWorkspace(
        { engine, sessionId, workspacePath: requestedWorkspace },
        get().sessions,
      );
      const key = sessionKey(engine, sessionId, workspacePath);
      const syncEngine = engine !== get().activeEngine;
      if (syncEngine) writeStored(ENGINE_PREF_KEY, engine);
      set((s) => {
        // The session remembers the model/effort/provider it ran, and our own
        // record is the only place that carries the provider ("agentrouter qunyou/x",
        // while the engine transcript keeps the bare "x"). Fold any missing
        // remembered fields, tab activation and unseen clearing into ONE
        // store commit so tab switches do not fan out multiple renders.
        const meta = s.sessions.find(
          (x) => x.engine === engine && x.sessionId === sessionId,
        );
        const curSession = s.bySession[key];
        let bySession = s.bySession;
        if (meta) {
          const needModel = Boolean(meta.model && !curSession?.activeModel);
          // Our own saved selector is also the launch record, independent of
          // whatever name the engine last reported running (#1554).
          const needRequestedModel = Boolean(meta.model && !curSession?.requestedModel);
          const needEffort = Boolean(meta.effort && !curSession?.activeEffort);
          const needProvider = Boolean(meta.provider && !curSession?.activeProvider);
          if (needModel || needRequestedModel || needEffort || needProvider) {
            bySession = {
              ...s.bySession,
              [key]: {
                ...(curSession ?? EMPTY_SESSION),
                ...(needModel ? { activeModel: meta.model } : {}),
                ...(needRequestedModel ? { requestedModel: meta.model } : {}),
                ...(needEffort ? { activeEffort: meta.effort } : {}),
                ...(needProvider ? { activeProvider: meta.provider } : {}),
              },
            };
          }
        }
        // Native sessions read effort/provider from SessionState/database.
        // Strip legacy per-tab fields only when actually present; otherwise
        // preserve the stored tab & openTabs references so the sidebar and
        // tab-strip memos skip rebuilding on every switch.
        const stored = s.openTabs.find((t) =>
          sameTab(t, engine, sessionId, workspacePath),
        );
        const stripLegacy =
          stored !== undefined &&
          (stored.effort !== undefined || stored.provider !== undefined);
        const tab: ActiveSession = stored
          ? stripLegacy
            ? { ...stored, effort: undefined, provider: undefined }
            : stored
          : { engine, sessionId, workspacePath };
        const openTabs = !stored
          ? [...s.openTabs, tab]
          : stripLegacy
            ? s.openTabs.map((t) => (t === stored ? tab : t))
            : s.openTabs;
        if (openTabs !== s.openTabs) persistTabs(openTabs, tab);
        else if (s.active !== tab) persistActiveTab(tab);
        const unseen = key in s.unseen ? omitKey(s.unseen, key) : s.unseen;
        if (
          openTabs === s.openTabs &&
          s.active === tab &&
          unseen === s.unseen &&
          s.activeEngine === engine &&
          bySession === s.bySession
        ) {
          return {};
        }
        return {
          openTabs,
          active: tab,
          unseen,
          activeEngine: engine,
          ...(bySession !== s.bySession ? { bySession } : {}),
        };
      });
      await readPast(engine, sessionId, key);
    },

    readMissedPast: async (engine, sessionId, workspacePath) => {
      const key = sessionKey(engine, sessionId, workspacePath);
      if (get().bySession[key]?.historyEvicted) await readPast(engine, sessionId, key, true);
    },

    reloadSession: async (session) => {
      const { engine, sessionId, workspacePath } = session;
      const key = sessionKey(engine, sessionId, workspacePath);
      const existing = get().bySession[key];
      if (get().streamingByKey[key] || existing?.streaming) {
        set({ actionError: i18n.t("chat.sessionRefreshRunning") });
        return;
      }
      if (existing?.loading || get().archivedSessionKeys[key]) return;
      // A status append replaces `messages`, which would make every `unchanged`
      // check below fail and drop this refresh without any feedback.
      cancelStatusRefresh(key);
      patchSession(set, key, { loading: true, error: null, historyReadId: undefined, historyReloadId: ++historyReloadId });
      set({ actionError: null });
      const snapshot = get().bySession[key];
      const plansPromise = ipc.listPlanReviews(engine, sessionId).catch(() => null);
      const unchanged = () => {
        const current = get().bySession[key];
        return current && current.historyReloadId === snapshot.historyReloadId && !get().archivedSessionKeys[key] &&
          !get().streamingByKey[key] && !current.streaming &&
          current.messages === snapshot.messages &&
          current.settledRunIds === snapshot.settledRunIds;
      };
      try {
        // Keep the already-visible history window, including more than one native page.
        let remaining = Math.max(100, snapshot.messages.length);
        let before: number | null = null;
        let subagentHistory = snapshot.subagentHistory;
        let latestUsage: unknown = null;
        const pages = [];
        do {
          const page = await loadHistoryPage(engine, sessionId, Math.min(500, remaining), before, pages.length === 0);
          if (!unchanged()) return;
          markTranscriptRows(page.messages);
          markTranscriptRows(page.subagentHistory);
          if (pages.length === 0) latestUsage = page.latestUsage ?? null;
          pages.push(page.messages);
          remaining -= page.messages.length;
          before = page.nextBefore;
          subagentHistory = page.subagentHistory;
          if (page.messages.length === 0) break;
        } while (remaining > 0 && before !== null);
        let messages = pages.reverse().flat();
        const plans = await plansPromise;
        if (!unchanged()) return;
        const reviews = plans ?? [...planReviewsIn(snapshot.messages), ...(get().pendingPlanReviewsByKey[key] ?? [])];
        messages = appendAfterHistory(
          mergePlanReviewHistory(messages, reviews) ?? messages,
          snapshot.messages.filter(pendingControl),
        );
        let usage: unknown = latestUsage;
        for (let index = messages.length - 1; index >= 0; index--) {
          if (messages[index].usage) {
            usage = messages[index].usage;
            break;
          }
        }
        set((s) => {
          const cur = s.bySession[key];
          return {
            bySession: {
              ...s.bySession,
              [key]: { ...cur, messages, subagentHistory, nextBefore: before, usage, turnUsage: null, loading: false },
            },
            pendingPlanReviewsByKey: updatePendingPlanReviews(s.pendingPlanReviewsByKey, key, planReviewsIn(messages), cur.planReviewResume),
          };
        });
      } catch (error) {
        if (unchanged()) set({ actionError: i18n.t("chat.sessionRefreshFailed", { error: errorText(error) }) });
      } finally {
        // Deleted/archived entries must not be recreated by a late completion.
        if (get().bySession[key]?.historyReloadId === snapshot.historyReloadId) {
          patchSession(set, key, { loading: false, historyReloadId: undefined });
          // A failed reload keeps the previous window, which can still have
          // running agents just like a successfully refreshed window.
          armStatusRetry(key);
        }
      }
    },

    forkSession: async (engine, sessionId, workspacePath, anchor, how) => {
      const key = sessionKey(engine, sessionId, workspacePath);
      // Re-entry guard: a fork is a "persisted on click" IPC; a double click makes the backend create two branches -
      // each gets its own title number, and the user ends up with two identical-looking sessions. While a fork from the same source session is in flight,
      // further clicks are dropped; the entry point is greyed out as "in progress".
      //
      // Scope: `forkingByKey` is **this window's** store state, it only blocks repeated clicks within the same renderer
      // process. When the LAN web client and the desktop fork at the same time they drive the same process, and the backend
      // runs forks one at a time (the in-process lock of `fork_session_blocking`), so numbers don't collide. The only case still not covered
      // is two processes running on the same data directory (the app has no single-instance lock): numbering is "read title snapshot ->
      // write later" in two steps, not atomic across processes, so both may pick the same `#N`.
      if (get().forkingByKey[key]) return null;
      set((s) => ({ forkingByKey: { ...s.forkingByKey, [key]: true } }));
      try {
        // The backend **persists on click**: it computes the cut point, writes the inherited prefix transcript and registers the sessions
        // row in one go. So by the time we get the plan the branch is already a real session - no need
        // to send a message to "land" it (lazy landing would leave the branch window empty after the click).
        // The branch title is generated by the **backend** (`<source title> (fork #N)`): the number must be checked against existing titles,
        // which only the backend knows; the suffix is language-neutral, so it doesn't go through i18n.
        //
        // ⚠️ This step gets its own try: only **the fork itself failing** says "could not create branch". If inserting the tab
        // or reading history fails below, the branch already exists, and that message would make the user think the click did nothing.
        let plan;
        try {
          plan = await ipc.forkSession(engine, sessionId, anchor ?? null);
        } catch (error) {
          // Say **what** failed: a bare raw error doesn't tell the user that the fork went wrong
          // (e.g. the turn couldn't be located, or the source file was changed externally).
          if (how?.quiet) console.warn("[fork] no copy of the conversation", error);
          else set({ actionError: i18n.t("chat.forkFailed", { reason: errorText(error) }) });
          return null;
        }
        // The branch's `sessions` row is written by the backend under the **source session's workspace**, and the tab must follow it,
        // otherwise when the source was opened from search/plugins etc. and the caller's workspace differs, the branch's first turn
        // would start in another cwd - and engines resolve transcripts by cwd, so `--resume` might not find
        // the branch file just written. Older backends that don't return the field fall back to the caller's workspace.
        const branchWorkspace = plan.workspacePath ?? workspacePath;
        // Degradation must be **reported**: the branch exists, but when the last step (inheriting the source session's model / thinking
        // level / provider) has failures, the branch's first turn uses the engine defaults. The backend only logs it, and the packaged
        // GUI has no console, so without a notice the user would never know - they'd just wonder "why did the branch switch model".
        if (plan.degraded && plan.degraded.length > 0) {
          set({
            actionError: i18n.t("chat.forkDegraded", {
              items: plan.degraded.map((item) => i18n.t(`chat.forkDegradedItem.${item}`)).join(", "),
            }),
          });
        }
        const tab: ActiveSession = {
          engine: plan.sourceEngine,
          sessionId: plan.targetSessionId,
          workspacePath: branchWorkspace,
        };
        how?.beforeOpen?.();
        set((s) => {
          // Don't insert this branch again if it is already open (repeated click).
          const openTabs = s.openTabs.some((t) =>
            sameTab(t, tab.engine, tab.sessionId, branchWorkspace),
          )
            ? s.openTabs
            : [...s.openTabs, tab];
          persistTabs(openTabs, tab);
          return { openTabs, active: tab, activeEngine: tab.engine };
        });
        // Load the inherited history into the timeline right away: the branch tab must **immediately** show the chat before
        // the fork point, not wait for the user to switch away and back. The session-activated broadcast comes from selectSession
        // (activateTab in tabs.ts uses the same path), so it isn't sent a second time here.
        //
        // If this step fails the branch exists and the tab is inserted, so do **not** report "could not create branch":
        // let `selectSession`'s own error channel handle it (it attaches the error to the session, and the UI
        // shows the load failure with a retry). Only a log line here, to tell "the fork failed" apart from
        // "the fork succeeded but history didn't load".
        try {
          await get().selectSession(plan.sourceEngine, plan.targetSessionId, branchWorkspace);
          const copied = get().bySession[sessionKey(plan.sourceEngine, plan.targetSessionId, branchWorkspace)]?.messages.at(-1);
          if (copied) rememberFork(plan.targetSessionId, { engine, sessionId, workspacePath, lastSeq: copied.seq });
        } catch (error) {
          console.error("[fork] conversation forked, but reading its history failed", error);
        }
        return tab;
      } finally {
        // Clear on failure too, otherwise the entry point stays "in progress" forever.
        set((s) => {
          const forkingByKey = { ...s.forkingByKey };
          delete forkingByKey[key];
          return { forkingByKey };
        });
      }
    },

    loadEarlier: async (key) => {
      const { active, bySession, openTabs } = get();
      // When split, each pane loads older history on its own; without a key it still uses the active session.
      const targetKey =
        key ??
        (active
          ? sessionKey(active.engine, active.sessionId, active.workspacePath)
          : "");
      if (!targetKey) return;
      const tab = openTabs.find(
        (t) => sessionKey(t.engine, t.sessionId, t.workspacePath) === targetKey,
      );
      if (!tab?.sessionId) return;
      const state = bySession[targetKey];
      if (!state?.nextBefore || state.loading) return;
      const readId = state.historyReadId ?? ++historyReloadId;
      patchSession(set, targetKey, { loading: true, historyReadId: readId });
      try {
        const page = await loadHistoryPage(
          tab.engine,
          tab.sessionId,
          100,
          state.nextBefore,
        );
        if (!ownsRead(targetKey, readId)) return;
        markTranscriptRows(page.messages);
        markTranscriptRows(page.subagentHistory);
        patchSession(set, targetKey, {
          messages: [
            ...page.messages,
            ...(get().bySession[targetKey] ?? EMPTY_SESSION).messages,
          ],
          nextBefore: page.nextBefore,
          subagentHistory: page.subagentHistory,
          loading: false,
        });
      } catch {
        if (ownsRead(targetKey, readId)) patchSession(set, targetKey, { loading: false });
      }
    },

    archiveSession: async (session) => {
      const { engine, sessionId, workspacePath } = session;
      const key = sessionKey(engine, sessionId, workspacePath);
      if (get().streamingByKey[key]) {
        set({ actionError: i18n.t("chat.archiveRunning") });
        return;
      }
      try {
        await ipc.archiveSession(session);
      } catch (error) {
        set({ actionError: errorText(error) });
        return;
      }
      get().forgetArchivedSession(session);
    },

    forgetArchivedSession: (session) => {
      const { engine, sessionId, workspacePath } = session;
      const key = sessionKey(engine, sessionId, workspacePath);
      set((s) => {
        const bySession = { ...s.bySession };
        const drafts = { ...s.drafts };
        delete bySession[key];
        delete drafts[key];
        return {
          sessions: s.sessions.filter(
            (item) => !(item.engine === engine && item.sessionId === sessionId),
          ),
          archivedSessionKeys: { ...s.archivedSessionKeys, [key]: true },
          bySession,
          pendingPlanReviewsByKey: withoutPendingPlanReviews(s.pendingPlanReviewsByKey, [key]),
          drafts,
          ...dropComposerState(s, [key]),
          unseen: omitKey(s.unseen, key),
          actionError: null,
        };
      });
      forgetClosedTab(key);
      const tab = get().openTabs.find(
        (item) => item.engine === engine && item.sessionId === sessionId,
      );
      if (tab) get().closeTab(engine, sessionId, tab.workspacePath);
    },

    deleteSession: async (engine, sessionId) => {
      try {
        await ipc.deleteSession(engine, sessionId);
      } catch (error) {
        set({ actionError: errorText(error) });
        return;
      }
      get().forgetDeletedSession(engine, sessionId);
    },

    forgetDeletedSession: (engine, sessionId) => {
      set({ actionError: null });
      const key = sessionKey(engine, sessionId, "");
      setSingleUse(key, false);
      setChatColor(key, null);
      forgetChatInOrders(key);
      const tab = get().openTabs.find(
        (t) => t.engine === engine && t.sessionId === sessionId,
      );
      set((s) => {
        // Permanent delete: the cached session state is dead weight.
        const bySession = { ...s.bySession };
        const drafts = { ...s.drafts };
        const streamingByKey = { ...s.streamingByKey };
        const retryingByKey = { ...s.retryingByKey };
        delete bySession[key];
        delete drafts[key];
        // Deleting a running session must clear its flat-map flags too:
        // nothing re-scans a deleted key later (archive is swept by
        // refreshSessions; a delete is gone for good).
        delete streamingByKey[key];
        delete retryingByKey[key];
        return {
          sessions: s.sessions.filter(
            (x) => !(x.engine === engine && x.sessionId === sessionId),
          ),
          bySession,
          pendingPlanReviewsByKey: withoutPendingPlanReviews(s.pendingPlanReviewsByKey, [key]),
          drafts,
          ...dropComposerState(s, [key]),
          streamingByKey,
          retryingByKey,
          unseen: omitKey(s.unseen, key),
        };
      });
      // The closed-tab reopen cache must not keep the dead key either.
      forgetClosedTab(key);
      if (tab) {
        // removeTab activates the neighboring tab when the deleted one was active.
        removeTab(engine, sessionId, tab.workspacePath);
      } else {
        set((s) => ({
          active:
            s.active?.sessionId === sessionId && s.active.engine === engine
              ? null
              : s.active,
        }));
      }
    },

    pinSession: async (engine, sessionId, pinned) => {
      try {
        await ipc.pinSession(engine, sessionId, pinned);
        await get().refreshSessions();
        set({ actionError: null });
      } catch (error) {
        set({ actionError: errorText(error) });
      }
    },

    renameSession: async (engine, sessionId, title) => {
      try {
        await ipc.renameSession(engine, sessionId, title);
        await get().refreshSessions();
        set({ actionError: null });
      } catch (error) {
        set({ actionError: errorText(error) });
      }
    },
  };
}
