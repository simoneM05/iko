/**
 * Triggering and running the background review (the Bot memory setting "Review in the background after a session ends").
 *
 * Rules:
 * - Triggers once every `reviewEveryNTurns` (default 5) accumulated turns;
 * - When a session ends (tab closed, switched away) and there are still unreviewed turns, run one more;
 * - Only one at a time per session; a failure puts the turn count back so the next trigger retries;
 * - The review itself is the backend `memory_review` command (one HTTP call through the API channel configured
 *   for that engine); this module only assembles context, throttles, and writes the result into the memory store for the panel.
 *
 * No channel, switch off, Bot deleted and the like are not decided here: the switch and the Bot's existence are filtered out
 * while assembling context, and a missing channel comes back from the backend as a skipped reason (explained in place in the UI).
 */

import { ipc, type BotConfig, type MemoryReviewOutcome, type Message } from "@thock/ipc";
import { stripAgentBlock } from "./agent-block";
import { useMemoryStore } from "./memory";

/** One review input sent to the backend (the transcript is already trimmed once; the backend trims again). */
export interface ReviewContext {
  /** Session key (`engine/sessionId` or draft key), used only for deduplication in this module. */
  key: string;
  botId: string;
  engine: string;
  providerId: string | null;
  model: string | null;
  /** This Bot's review cadence (`reviewEveryNTurns`). */
  everyNTurns: number;
  transcript: string;
}

/** Whether the Bot takes part in reviews, and its cadence. Memory or review switched off, or a deleted Bot, means no:
 *  review is a sub-feature of memory; without memory there is nothing to tidy up. */
export function reviewSchedule(
  bot: Pick<BotConfig, "memory"> | null,
): { everyNTurns: number } | null {
  if (!bot || bot.memory.enabled === false || bot.memory.reviewEnabled === false) {
    return null;
  }
  return { everyNTurns: bot.memory.reviewEveryNTurns };
}

/** Max conversation characters sent in one review: beyond that only the most recent part is kept. */
const TRANSCRIPT_CHARS = 20_000;
/** Per-message character cap: one huge paste should not push the whole conversation out of the window. */
const MESSAGE_CHARS = 4_000;

/** Session messages → review text: only user and assistant bodies, with the injected Bot prompt block removed
 *  (the ledgers are sent to the model separately; injecting them again only muddles its judgement), overly long messages truncated in place,
 *  and when the total is over the limit the most recent part is kept. */
export function reviewTranscript(messages: Message[]): string {
  const lines: string[] = [];
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    const raw = message.role === "user" ? stripAgentBlock(message.text).text : message.text;
    const text = raw.trim();
    if (!text) continue;
    // Cut by characters (not UTF-16 code units): an emoji cut in half becomes a lone surrogate, and over IPC
    // JSON parsing may fail outright.
    const clipped =
      text.length > MESSAGE_CHARS
        ? `${[...text].slice(0, MESSAGE_CHARS).join("")}…`
        : text;
    lines.push(`${message.role === "user" ? "User" : "Assistant"}: ${clipped}`);
  }
  const joined = lines.join("\n\n");
  if (joined.length <= TRANSCRIPT_CHARS) return joined;
  // Trim by characters (emoji / CJK are never split): the review looks at the session that just ended, so keep the tail.
  const chars = [...joined];
  return `…(earlier messages omitted)\n${chars.slice(chars.length - TRANSCRIPT_CHARS).join("")}`;
}

/** Session key → turns since the last review. In memory: counting restarts after a restart, which does not affect correctness
 *  (the next trigger just comes a little earlier). */
const turnsSinceReview = new Map<string, number>();
/** Session keys with a review running, so one session never stacks requests. */
const inFlight = new Set<string>();

function restoreTurns(key: string, turns: number) {
  turnsSinceReview.set(key, (turnsSinceReview.get(key) ?? 0) + turns);
}

function report(botId: string, outcome: MemoryReviewOutcome) {
  useMemoryStore.getState().setReview(botId, outcome);
  const store = useMemoryStore.getState();
  // Only refresh when the panel is looking at this Bot: a refresh switches the store's botId away,
  // leaving another Bot's panel showing an empty view.
  if (store.botId === botId && (outcome.applied > 0 || outcome.staged > 0)) {
    void store.refresh(botId);
  }
}

async function runReview(ctx: ReviewContext, turns: number) {
  if (inFlight.has(ctx.key)) {
    restoreTurns(ctx.key, turns);
    return;
  }
  inFlight.add(ctx.key);
  try {
    const outcome = await ipc.memoryReview({
      botId: ctx.botId,
      engine: ctx.engine,
      providerId: ctx.providerId,
      model: ctx.model,
      transcript: ctx.transcript,
    });
    if (
      outcome.status === "failed" ||
      (outcome.status === "skipped" && outcome.message === "busy")
    ) {
      // A failure does not swallow the turns: on channel hiccups or upstream 5xx the next trigger retries;
      // another session of the same Bot already reviewing (busy) is not this session's fault either, so put them back for next time.
      restoreTurns(ctx.key, turns);
    }
    report(ctx.botId, outcome);
  } catch (error) {
    restoreTurns(ctx.key, turns);
    report(ctx.botId, {
      status: "failed",
      applied: 0,
      staged: 0,
      failed: 0,
      message: error instanceof Error ? error.message : String(error),
      at: Date.now(),
    });
  } finally {
    inFlight.delete(ctx.key);
  }
}

/** One conversation turn ended: trigger when the cadence is reached, otherwise just count. */
export function noteTurnCompleted(ctx: ReviewContext): void {
  const turns = (turnsSinceReview.get(ctx.key) ?? 0) + 1;
  const every = Math.max(1, ctx.everyNTurns);
  if (turns >= every) {
    turnsSinceReview.set(ctx.key, 0);
    void runReview(ctx, turns);
  } else {
    turnsSinceReview.set(ctx.key, turns);
  }
}

/** Session ended (tab closed / switched away): run one more review if there are unreviewed turns. */
export function noteSessionEnded(ctx: ReviewContext): void {
  const turns = turnsSinceReview.get(ctx.key) ?? 0;
  if (turns <= 0) return;
  turnsSinceReview.set(ctx.key, 0);
  void runReview(ctx, turns);
}

/** For tests: clear the in-process counters and in-flight markers. */
export function resetMemoryReviewState(): void {
  turnsSinceReview.clear();
  inFlight.clear();
}
