import { describe, expect, it } from "vitest";
import type { Message } from "@thock/ipc";
import { waitingChatCount } from "@thock/chat/features/chat/app-presence";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";

const asks = (status: "pending" | "answered"): Message =>
  ({ seq: 1, role: "question", text: "Which?", ts: null, question: { requestId: "r", runId: "x", status } }) as unknown as Message;

describe("number on the app icon", () => {
  it("counts each chat that waits once", () => {
    expect(
      waitingChatCount({
        unseen: { a: true, b: true },
        pendingPlanReviewsByKey: {},
        bySession: {
          a: { ...EMPTY_SESSION, messages: [asks("pending")] },
          c: { ...EMPTY_SESSION, messages: [asks("pending")] },
          d: { ...EMPTY_SESSION, messages: [asks("answered")] },
        },
      }),
    ).toBe(3);
  });

  it("is nothing when nobody waits", () => {
    expect(waitingChatCount({ unseen: {}, pendingPlanReviewsByKey: {}, bySession: { a: { ...EMPTY_SESSION } } })).toBe(0);
  });
});
