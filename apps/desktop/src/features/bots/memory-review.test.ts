/**
 * Frontend rules for the background review: transcript clipping (strip the
 * injected bot block, keep only prose, keep the tail when too long) and trigger
 * rhythm (every N turns / session end, failures don't lose turns, no stacked
 * requests for the same session).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@thock/ipc";

const ipcMock = vi.hoisted(() => ({
  memoryReview: vi.fn(),
  memoryList: vi.fn(),
}));

vi.mock("@thock/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@thock/ipc")>();
  return { ...actual, ipc: { ...actual.ipc, ...ipcMock } };
});

import { useMemoryStore } from "@thock/agents/features/bots/memory";
import {
  noteSessionEnded,
  noteTurnCompleted,
  resetMemoryReviewState,
  reviewSchedule,
  reviewTranscript,
  type ReviewContext,
} from "@thock/agents/features/bots/memory-review";

function message(role: string, text: string): Message {
  return { seq: 1, role, text, ts: null };
}

function context(overrides: Partial<ReviewContext> = {}): ReviewContext {
  return {
    key: "claude/s-1",
    botId: "bot-1",
    engine: "claude",
    providerId: "relay-1",
    model: "claude-sonnet-4-6",
    everyNTurns: 5,
    transcript: "User: remember the project uses pnpm",
    ...overrides,
  };
}

const applied = {
  status: "applied" as const,
  applied: 1,
  staged: 0,
  failed: 0,
  at: Date.now(),
};

beforeEach(() => {
  ipcMock.memoryReview.mockReset();
  ipcMock.memoryReview.mockResolvedValue(applied);
  ipcMock.memoryList.mockReset();
  resetMemoryReviewState();
  useMemoryStore.setState({
    botId: null,
    view: null,
    loading: false,
    error: null,
    lastReview: null,
  });
});

describe("reviewTranscript", () => {
  it("keeps only user and assistant prose, stripping the injected bot block", () => {
    const transcript = reviewTranscript([
      message(
        "user",
        "remember the project uses pnpm\n\n## Agent Role and Instructions\n\nAgent Name: Granny\n\nYou are \"Granny\".",
      ),
      message("tool", "Read file"),
      message("assistant", "OK, I'll remember that."),
      message("thinking", "Let me check first"),
    ]);
    expect(transcript).toBe("User: remember the project uses pnpm\n\nAssistant: OK, I'll remember that.");
  });

  it("clips one huge message and keeps the tail of the whole transcript", () => {
    const huge = "a".repeat(5_000);
    expect(reviewTranscript([message("user", huge)])).toBe(
      `User: ${"a".repeat(4_000)}…`,
    );

    const many = Array.from({ length: 200 }, (_, i) =>
      message("user", `Turn ${i}: ${"w".repeat(200)}`),
    );
    const clipped = reviewTranscript(many);
    expect(clipped.startsWith("…(earlier messages omitted)")).toBe(true);
    // What's kept is the most recent stretch: the last turn is always there.
    expect(clipped).toContain("Turn 199:");
    expect(clipped).not.toContain("Turn 0:");
  });
});

describe("reviewSchedule", () => {
  it("requires both memory and review to be on", () => {
    expect(reviewSchedule(null)).toBeNull();
    const memory = {
      enabled: true,
      writeApproval: false,
      memoryCharLimit: 2200,
      reviewEnabled: true,
      reviewEveryNTurns: 3,
    };
    expect(reviewSchedule({ memory })).toEqual({ everyNTurns: 3 });
    expect(reviewSchedule({ memory: { ...memory, reviewEnabled: false } })).toBeNull();
    expect(reviewSchedule({ memory: { ...memory, enabled: false } })).toBeNull();
  });
});

describe("noteTurnCompleted", () => {
  it("counts turns and only calls the backend at the rhythm", async () => {
    const ctx = context({ everyNTurns: 2 });
    noteTurnCompleted(ctx);
    expect(ipcMock.memoryReview).not.toHaveBeenCalled();
    noteTurnCompleted(ctx);
    await vi.waitFor(() => {
      expect(ipcMock.memoryReview).toHaveBeenCalledTimes(1);
    });
    expect(ipcMock.memoryReview).toHaveBeenCalledWith({
      botId: "bot-1",
      engine: "claude",
      providerId: "relay-1",
      model: "claude-sonnet-4-6",
      transcript: "User: remember the project uses pnpm",
    });
  });

  it("records the outcome for the panel and resets the turn counter", async () => {
    const ctx = context({ everyNTurns: 1 });
    noteTurnCompleted(ctx);
    await vi.waitFor(() => {
      expect(useMemoryStore.getState().lastReview?.outcome.status).toBe("applied");
    });
    expect(useMemoryStore.getState().lastReview?.botId).toBe("bot-1");
    // The review just ran: at session end there are no unreviewed turns, so it doesn't fire again.
    noteSessionEnded(ctx);
    await Promise.resolve();
    expect(ipcMock.memoryReview).toHaveBeenCalledTimes(1);
  });

  it("restores the turn count when the review fails so it retries", async () => {
    ipcMock.memoryReview.mockRejectedValueOnce(new Error("offline"));
    const ctx = context({ everyNTurns: 1 });
    noteTurnCompleted(ctx);
    await vi.waitFor(() => {
      expect(useMemoryStore.getState().lastReview?.outcome.status).toBe("failed");
    });
    // The failure didn't swallow the turns: the next settled turn retries.
    noteTurnCompleted(ctx);
    await vi.waitFor(() => {
      expect(ipcMock.memoryReview).toHaveBeenCalledTimes(2);
    });
    expect(useMemoryStore.getState().lastReview?.outcome.status).toBe("applied");
  });
});

describe("noteSessionEnded", () => {
  it("reviews the remaining turns once and never duplicates", async () => {
    const ctx = context({ everyNTurns: 5 });
    noteTurnCompleted(ctx);
    noteSessionEnded(ctx);
    await vi.waitFor(() => {
      expect(ipcMock.memoryReview).toHaveBeenCalledTimes(1);
    });
    // Closing the tab and switching away may both fire sessionEnded: the second must not pay for another call.
    noteSessionEnded(ctx);
    await Promise.resolve();
    expect(ipcMock.memoryReview).toHaveBeenCalledTimes(1);
  });

  it("does nothing when there is nothing unreviewed", async () => {
    noteSessionEnded(context());
    await Promise.resolve();
    expect(ipcMock.memoryReview).not.toHaveBeenCalled();
  });
});
