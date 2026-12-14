import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@thock/workbench/features/chat/center-surfaces", () => ({ dismissCenterSurfaces: vi.fn() }));

const sendMock = vi.fn();
const interruptMock = vi.fn();
const selectMock = vi.fn();
const chatState = {
  sessions: [] as { engine: string; sessionId: string; workspacePath: string }[],
  streamingByKey: {} as Record<string, boolean>,
  bySession: {} as Record<string, { error?: string; messages: unknown[] }>,
  openTabs: [] as { engine: string; sessionId: string | null; workspacePath: string; model?: string }[],
};
vi.mock("@thock/chat/features/chat/store", () => ({
  useChatStore: {
    getState: () => ({ ...chatState, send: sendMock, interrupt: interruptMock, selectSession: selectMock }),
  },
}));

import { startMcpChatRun } from "./session-run-bridge";

describe("MCP session-run bridge", () => {
  beforeEach(() => {
    sendMock.mockReset();
    selectMock.mockReset();
    selectMock.mockResolvedValue(undefined);
    chatState.sessions = [];
    chatState.streamingByKey = {};
    chatState.bySession = {};
    chatState.openTabs = [];
    interruptMock.mockReset();
    interruptMock.mockResolvedValue(undefined);
  });

  it("sends through the chat store with per-run overrides", async () => {
    // onStarted is called before send resolves (the host implementation relies on this).
    sendMock.mockImplementation(async (_prompt, _images, options, target) => {
      expect(target).toEqual({
        engine: "pi",
        sessionId: null,
        workspacePath: "/repo/wt",
        model: "deepseek/deepseek-flash",
        effort: "xhigh",
        provider: "deepseek",
      });
      // The engine gives no session id in the spawn result (common); it announces it later.
      options.onStarted({ runId: "run-9", sessionId: null });
    });

    const handle = await startMcpChatRun("git-tasks", {
      engine: "pi",
      prompt: "review this PR",
      workspacePath: "/repo/wt",
      model: "deepseek/deepseek-flash",
      effort: "xhigh",
      providerId: "deepseek",
    });
    expect(handle).toEqual({ runId: "run-9", sessionId: null });
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid defs and surfaces send failures", async () => {
    await expect(startMcpChatRun("p", { engine: "", prompt: "x", workspacePath: "/w" })).rejects.toThrow(
      /empty engine/,
    );
    await expect(startMcpChatRun("p", { engine: "pi", prompt: "  ", workspacePath: "/w" })).rejects.toThrow(
      /empty prompt/,
    );

    sendMock.mockImplementation(async (_prompt, _images, options) => {
      options.onStarted({ runId: "run-fail", sessionId: null });
      throw new Error("engine missing");
    });
    await expect(
      startMcpChatRun("p", { engine: "pi", prompt: "x", workspacePath: "/w" }),
    ).rejects.toThrow("engine missing");
  });

  it("resumes the session after restoring native history", async () => {
    chatState.sessions = [{ engine: "claude", sessionId: "existing", workspacePath: "/repo" }];
    chatState.bySession["claude/existing"] = { messages: [{ text: "original history" }] };
    sendMock.mockImplementation(async (_prompt, _images, options, target) => {
      expect(selectMock).toHaveBeenCalledWith("claude", "existing", "/repo");
      expect(target.sessionId).toBe("existing");
      expect(chatState.bySession["claude/existing"].messages).toHaveLength(1);
      options.onStarted({ runId: "resume-run", sessionId: "existing" });
    });
    await expect(startMcpChatRun("personal-board", { engine: "claude", sessionId: "existing", workspacePath: "/repo", prompt: "fix column" })).resolves.toEqual({ runId: "resume-run", sessionId: "existing" });
  });

  it("rejects missing, mismatched or busy sessions without creating a replacement turn", async () => {
    chatState.sessions = [{ engine: "claude", sessionId: "existing", workspacePath: "/repo" }];
    const def = { engine: "claude", sessionId: "existing", workspacePath: "/wrong", prompt: "fix" };
    await expect(startMcpChatRun("p", def)).rejects.toThrow(/session_not_found/);
    await expect(startMcpChatRun("p", { ...def, workspacePath: "/repo", engine: "pi" })).rejects.toThrow(/session_not_found/);
    chatState.streamingByKey["claude/existing"] = true;
    await expect(startMcpChatRun("p", { ...def, workspacePath: "/repo" })).rejects.toThrow(/session_busy/);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("re-checks busy state after restoring history and releases the resume lock on failure so it can retry", async () => {
    chatState.sessions = [{ engine: "claude", sessionId: "existing", workspacePath: "/repo" }];
    const def = { engine: "claude", sessionId: "existing", workspacePath: "/repo", prompt: "fix" };
    selectMock.mockImplementationOnce(async () => { chatState.streamingByKey["claude/existing"] = true; });
    await expect(startMcpChatRun("p", def)).rejects.toThrow(/session_busy/);
    chatState.streamingByKey = {};
    chatState.bySession["claude/existing"] = { error: "read failed", messages: [] };
    await expect(startMcpChatRun("p", def)).rejects.toThrow(/session_load_failed/);
    chatState.bySession = {};
    sendMock.mockRejectedValueOnce(Error("engine missing"));
    await expect(startMcpChatRun("p", def)).rejects.toThrow(/engine missing/);
    sendMock.mockImplementationOnce(async (_prompt, _images, options) => options.onStarted({ runId: "retry-resume", sessionId: "existing" }));
    await expect(startMcpChatRun("p", def)).resolves.toEqual({ runId: "retry-resume", sessionId: "existing" });
  });

  it("blocks two plugins from sending concurrently while the same session loads history", async () => {
    chatState.sessions = [{ engine: "claude", sessionId: "existing", workspacePath: "/repo" }];
    let release!: () => void;
    selectMock.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
    const def = { engine: "claude", sessionId: "existing", workspacePath: "/repo", prompt: "fix" };
    const first = startMcpChatRun("p", def);
    await vi.waitFor(() => expect(selectMock).toHaveBeenCalled());
    await expect(startMcpChatRun("q", def)).rejects.toThrow(/session_busy/);
    sendMock.mockImplementationOnce(async (_prompt, _images, options) => options.onStarted({ runId: "race-resume", sessionId: "existing" }));
    release();
    await first;
  });
});
