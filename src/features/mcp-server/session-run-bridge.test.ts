import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/chat/center-surfaces", () => ({ dismissCenterSurfaces: vi.fn() }));

const sendMock = vi.fn();
const interruptMock = vi.fn();
const selectMock = vi.fn();
const chatState = {
  sessions: [] as { engine: string; sessionId: string; workspacePath: string }[],
  streamingByKey: {} as Record<string, boolean>,
  bySession: {} as Record<string, { error?: string; messages: unknown[] }>,
  openTabs: [] as { engine: string; sessionId: string | null; workspacePath: string; model?: string }[],
};
vi.mock("@/features/chat/store", () => ({
  useChatStore: {
    getState: () => ({ ...chatState, send: sendMock, interrupt: interruptMock, selectSession: selectMock }),
  },
}));

import { startPluginChatRun } from "./session-run-bridge";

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
    // send 成功返回前 onStarted 会先被调用（宿主实现依赖这一点）。
    sendMock.mockImplementation(async (_prompt, _images, options, target) => {
      expect(target).toEqual({
        engine: "pi",
        sessionId: null,
        workspacePath: "/repo/wt",
        model: "deepseek/deepseek-flash",
        effort: "xhigh",
        provider: "deepseek",
      });
      // 引擎在 spawn 返回里不给 session id（很常见），稍后才 announce。
      options.onStarted({ runId: "run-9", sessionId: null });
    });

    const handle = await startPluginChatRun("git-tasks", {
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
    await expect(startPluginChatRun("p", { engine: "", prompt: "x", workspacePath: "/w" })).rejects.toThrow(
      /empty engine/,
    );
    await expect(startPluginChatRun("p", { engine: "pi", prompt: "  ", workspacePath: "/w" })).rejects.toThrow(
      /empty prompt/,
    );

    sendMock.mockImplementation(async (_prompt, _images, options) => {
      options.onStarted({ runId: "run-fail", sessionId: null });
      throw new Error("engine missing");
    });
    await expect(
      startPluginChatRun("p", { engine: "pi", prompt: "x", workspacePath: "/w" }),
    ).rejects.toThrow("engine missing");
  });

  it("恢复原生历史后续接会话", async () => {
    chatState.sessions = [{ engine: "claude", sessionId: "existing", workspacePath: "/repo" }];
    chatState.bySession["claude/existing"] = { messages: [{ text: "original history" }] };
    sendMock.mockImplementation(async (_prompt, _images, options, target) => {
      expect(selectMock).toHaveBeenCalledWith("claude", "existing", "/repo");
      expect(target.sessionId).toBe("existing");
      expect(chatState.bySession["claude/existing"].messages).toHaveLength(1);
      options.onStarted({ runId: "resume-run", sessionId: "existing" });
    });
    await expect(startPluginChatRun("personal-board", { engine: "claude", sessionId: "existing", workspacePath: "/repo", prompt: "fix column" })).resolves.toEqual({ runId: "resume-run", sessionId: "existing" });
  });

  it("拒绝不存在、不匹配或忙碌的会话，不创建替代轮次", async () => {
    chatState.sessions = [{ engine: "claude", sessionId: "existing", workspacePath: "/repo" }];
    const def = { engine: "claude", sessionId: "existing", workspacePath: "/wrong", prompt: "fix" };
    await expect(startPluginChatRun("p", def)).rejects.toThrow(/session_not_found/);
    await expect(startPluginChatRun("p", { ...def, workspacePath: "/repo", engine: "pi" })).rejects.toThrow(/session_not_found/);
    chatState.streamingByKey["claude/existing"] = true;
    await expect(startPluginChatRun("p", { ...def, workspacePath: "/repo" })).rejects.toThrow(/session_busy/);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("恢复历史后再次检查忙碌状态，失败时释放续接锁以便重试", async () => {
    chatState.sessions = [{ engine: "claude", sessionId: "existing", workspacePath: "/repo" }];
    const def = { engine: "claude", sessionId: "existing", workspacePath: "/repo", prompt: "fix" };
    selectMock.mockImplementationOnce(async () => { chatState.streamingByKey["claude/existing"] = true; });
    await expect(startPluginChatRun("p", def)).rejects.toThrow(/session_busy/);
    chatState.streamingByKey = {};
    chatState.bySession["claude/existing"] = { error: "read failed", messages: [] };
    await expect(startPluginChatRun("p", def)).rejects.toThrow(/session_load_failed/);
    chatState.bySession = {};
    sendMock.mockRejectedValueOnce(Error("engine missing"));
    await expect(startPluginChatRun("p", def)).rejects.toThrow(/engine missing/);
    sendMock.mockImplementationOnce(async (_prompt, _images, options) => options.onStarted({ runId: "retry-resume", sessionId: "existing" }));
    await expect(startPluginChatRun("p", def)).resolves.toEqual({ runId: "retry-resume", sessionId: "existing" });
  });

  it("同一会话加载历史时阻止两个插件并发发送", async () => {
    chatState.sessions = [{ engine: "claude", sessionId: "existing", workspacePath: "/repo" }];
    let release!: () => void;
    selectMock.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
    const def = { engine: "claude", sessionId: "existing", workspacePath: "/repo", prompt: "fix" };
    const first = startPluginChatRun("p", def);
    await vi.waitFor(() => expect(selectMock).toHaveBeenCalled());
    await expect(startPluginChatRun("q", def)).rejects.toThrow(/session_busy/);
    sendMock.mockImplementationOnce(async (_prompt, _images, options) => options.onStarted({ runId: "race-resume", sessionId: "existing" }));
    release();
    await first;
  });
});
