import { describe, expect, it } from "vitest";
import { derivePetStates } from "@thock/pet/features/pet/pet-state";

const chat = (session: Record<string, unknown>) => ({ bySession: { current: session } }) as never;

const firstStatus = (chatState: Parameters<typeof derivePetStates>[0]) =>
  derivePetStates(chatState)[0]?.status;

describe("pet state aggregation", () => {
  it("works on the v1.0.8 session shape without PR #1266 task signals", () => {
    const states = derivePetStates(
      chat({
        error: null,
        streaming: true,
        messages: [{ role: "thinking", text: "Analyzing", live: true }],
      })
    );

    expect(states[0]?.status).toBe("running");
    expect(states[0]?.activity).toBe("thinking");
  });

  it("prioritizes terminal failures over waiting", () => {
    expect(
      firstStatus(
        chat({
          error: null,
          streaming: false,
          backgroundActive: false,
          awaitingTasks: true,
          tasks: [{ status: "failed" }],
        })
      ),
    ).toBe("failed");
  });

  it("shows resumed session activity after a child task failed", () => {
    expect(
      firstStatus(
        chat({
          error: null,
          streaming: true,
          backgroundActive: false,
          awaitingTasks: false,
          tasks: [{ status: "failed" }],
          messages: [],
        })
      ),
    ).toBe("running");
  });

  it("keeps concurrent session names attached to their own states", () => {
    const session = (text: string) => ({
      messages: [{ role: "thinking", text, live: true }],
      error: null,
      streaming: true,
      backgroundActive: false,
      awaitingTasks: false,
      tasks: [],
    });
    const states = derivePetStates(
      {
        bySession: {
          "claude/session-a": session("A"),
          "claude/session-b": session("B"),
        },
        sessions: [
          {
            engine: "claude",
            sessionId: "session-a",
            workspacePath: "E:/a",
            title: "Session A",
            customTitle: null,
          },
          {
            engine: "claude",
            sessionId: "session-b",
            workspacePath: "E:/b",
            title: "Session B",
            customTitle: null,
          },
        ],
      } as never
    );

    expect(states.map((state) => [state.sessionKey, state.sessionName])).toEqual([
      ["claude/session-a", "Session A"],
      ["claude/session-b", "Session B"],
    ]);
  });
});
