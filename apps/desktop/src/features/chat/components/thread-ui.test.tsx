import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { ipc, type Message } from "@thock/ipc";
import * as clipboard from "@thock/ipc/clipboard";
import { setUiPref } from "@thock/ui/kit/ui-prefs";
import { useAgentPanel } from "@thock/chat/features/chat/agent-panel";
import { AgentPanel } from "@thock/chat/features/chat/components/AgentPanel";
import { AgentRows } from "@thock/chat/features/chat/components/AgentRows";
import { AnswerActions } from "@thock/chat/features/chat/components/AnswerActions";
import { RunStatusStrip } from "@thock/chat/features/chat/components/RunStatusStrip";
import { ThreadHead } from "@thock/chat/features/chat/components/ThreadHead";
import { ThreadRail } from "@thock/chat/features/chat/components/ThreadRail";
import type { ProcessItem } from "@thock/chat/features/chat/components/timeline-rows";
import { sessionKey, useChatStore } from "@thock/chat/features/chat/store";
import { EMPTY_SESSION, type SessionState } from "@thock/chat/features/chat/store/stream";
import type { TaskRun } from "@thock/chat/features/chat/store/tasks";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TAB = { engine: "claude", sessionId: "s-1", workspacePath: "/ws" };
const KEY = sessionKey("claude", "s-1", "/ws");
const AGENT: TaskRun = {
  id: "t1", toolCallId: "call-1", type: "agent", label: "Look at the queue", status: "running",
  activity: "Reading stream.ts", runId: "run-1", startedAt: Date.now() - 5000,
};
const CALL: ProcessItem = { type: "tool", text: "Task", callId: "call-1", args: { description: "Look at the queue", prompt: "Read it all" } };

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage("en");
  useAgentPanel.setState({ panel: null, stopped: new Set() });
  seed({});
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

function seed(session: Partial<SessionState>) {
  useChatStore.setState({ active: TAB, sessions: [], bySession: { [KEY]: { ...EMPTY_SESSION, ...session } } });
}
const render = (node: ReactNode) => act(async () => root.render(node));
const buttons = () => [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem]")];
function button(label: string): HTMLElement {
  const found = buttons().find((el) => el.getAttribute("aria-label") === label || el.textContent === label);
  expect(found, label).toBeTruthy();
  return found!;
}
const click = (label: string) => act(async () => button(label).click());
const pressOutside = () => act(async () => { document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
const pressEscape = () => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })); });

describe("agents of a turn", () => {
  it("says what the agent is doing, then what it found", async () => {
    seed({ tasks: { t1: AGENT } });
    await render(<AgentRows items={[CALL]} live />);
    expect(container.textContent).toContain("Look at the queue");
    expect(container.textContent).toContain("Reading stream.ts");
    await act(async () => seed({ tasks: { t1: { ...AGENT, status: "completed", summary: "The order is wrong" } } }));
    expect(container.textContent).toContain("The order is wrong");
    expect(container.textContent).not.toContain("Reading stream.ts");
  });

  it("does not claim that an old agent of the history still works", async () => {
    await render(<AgentRows items={[{ ...CALL, result: "All good" }]} live={false} />);
    expect(container.textContent).toContain("All good");
    expect(container.querySelector(".animate-spin")).toBeNull();
  });

  const panel = () => {
    const open = useAgentPanel.getState().panel;
    return open && <AgentPanel items={[CALL]} callId={open.callId} live sessionKey={KEY} workspacePath="/ws" />;
  };

  it("opens its work and closes it with a click elsewhere or Esc", async () => {
    seed({ tasks: { t1: AGENT }, agentSteps: { "call-1": [{ type: "tool", id: "x", name: "Bash", args: { command: "cargo test" } }] } });
    function View() {
      useAgentPanel((s) => s.panel);
      return <>{<AgentRows items={[CALL]} live />}{panel()}</>;
    }
    await render(<View />);
    const row = () => container.querySelector<HTMLElement>("button[data-agent-pop]")!;
    await act(async () => row().click());
    const section = () => container.querySelector("section");
    expect(section()!.textContent).toContain("Read it all");
    expect(section()!.textContent).toContain("$ cargo test");
    await act(async () => { section()!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
    expect(section()).not.toBeNull();
    await pressOutside();
    expect(section()).toBeNull();
    await act(async () => row().click());
    await pressEscape();
    expect(section()).toBeNull();
  });

  it("stops one agent, and offers it again when stopping failed", async () => {
    const stop = vi.spyOn(ipc, "stopTask").mockRejectedValueOnce("gone").mockResolvedValueOnce(undefined as never);
    seed({ tasks: { t1: AGENT } });
    await act(async () => useAgentPanel.getState().stop(AGENT));
    expect(useAgentPanel.getState().stopped.size).toBe(0);
    await act(async () => useAgentPanel.getState().stop(AGENT));
    expect(stop).toHaveBeenLastCalledWith("run-1", "t1");
    expect(useAgentPanel.getState().stopped.has("t1")).toBe(true);
  });
});

describe("agents and commands above the composer", () => {
  const strip = () => render(<RunStatusStrip sessionKey={KEY} engine="claude" workspacePath="/ws" />);
  const SHELL: TaskRun = { id: "b1", type: "shell", background: true, label: "npm run dev", status: "running", hasOutput: true, runId: "run-1", startedAt: Date.now() };

  it("lists the agents, stops them all, and closes on a click elsewhere", async () => {
    const stop = vi.spyOn(ipc, "stopTask").mockResolvedValue(undefined as never);
    seed({ tasks: { t1: AGENT, t2: { ...AGENT, id: "t2", toolCallId: "call-2", label: "Second" }, t3: { ...AGENT, id: "t3", toolCallId: "call-3", status: "completed" } } });
    await strip();
    await click("2 agents working");
    expect(container.textContent).toContain("2 working, 1 done");
    await click("Stop all");
    expect(stop.mock.calls).toEqual([["run-1", "t1"], ["run-1", "t2"]]);
    await pressOutside();
    expect(container.textContent).not.toContain("2 working, 1 done");
  });

  it("makes room for the agent opened from the list", async () => {
    seed({ tasks: { t1: AGENT } });
    await strip();
    await click("1 agent working");
    await act(async () => container.querySelector<HTMLElement>("li button")!.click());
    expect(useAgentPanel.getState().panel).toEqual({ sessionKey: KEY, callId: "call-1" });
    expect(container.querySelector("li")).toBeNull();
  });

  it("reads the output of a background command only when asked", async () => {
    const read = vi.spyOn(ipc, "taskOutput").mockResolvedValue("ready on :3000");
    seed({ tasks: { b1: SHELL } });
    await strip();
    await click("1 command running");
    expect(read).not.toHaveBeenCalled();
    await click("Show the output of npm run dev");
    expect(read).toHaveBeenCalledExactlyOnceWith("run-1", "b1");
    expect(container.textContent).toContain("ready on :3000");
  });

  it("stops reading the output once the panel is closed", async () => {
    vi.useFakeTimers();
    try {
      const read = vi.spyOn(ipc, "taskOutput").mockResolvedValue("x");
      seed({ tasks: { b1: SHELL } });
      await strip();
      await click("1 command running");
      await click("Show the output of npm run dev");
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(read).toHaveBeenCalledTimes(2);
      await pressEscape();
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("head of a thread", () => {
  const head = (props: Partial<Parameters<typeof ThreadHead>[0]> = {}) => render(
    <ThreadHead turnKey={1} steps={4} tools={7} agents={0} live={false} since={null} duration={240_000} folded onFold={onFold} {...props} />,
  );
  const onFold = vi.fn();
  beforeEach(() => { onFold.mockClear(); setUiPref("toolRows", "folded"); });

  it("says how the work went and opens it", async () => {
    await head();
    await click("Worked for 4 min, 4 steps");
    expect(onFold).toHaveBeenCalledExactlyOnceWith(1, false);
  });

  it("opens a closed thread when its commands are asked for", async () => {
    await head();
    await click("Show commands");
    expect(onFold).toHaveBeenCalledExactlyOnceWith(1, false);
    onFold.mockClear();
    await click("Hide commands");
    expect(onFold).not.toHaveBeenCalled();
  });
});

describe("copy menu", () => {
  const messages: Message[] = [
    { seq: 1, role: "user", text: "Why?", ts: null },
    { seq: 2, role: "tool", text: "Bash", ts: null, args: { command: "ls" } },
    { seq: 3, role: "assistant", text: "Because.", ts: null },
  ];
  const actions = () => render(<AnswerActions message={messages[2]} live={false} showFork={false} forkUnavailable={null} onFork={() => {}} />);

  it.each([
    ["Only the answer", "Because."],
    ["Question and answer", "Why?\n\nBecause."],
    ["The commands it ran", "ls"],
    ["The whole chat", "**You**\n\nWhy?\n\n**Claude Code**\n\nBecause."],
  ])("copies: %s", async (label, expected) => {
    const copy = vi.spyOn(clipboard, "copyText").mockResolvedValue(true);
    seed({ messages });
    await actions();
    await click("What to copy");
    await click(label);
    await vi.waitFor(() => expect(copy).toHaveBeenCalledExactlyOnceWith(expected));
  });
});

describe("the line of the steps", () => {
  const step = { icon: null, failed: false, current: true, first: false, last: true, joined: true, joins: false };

  it("draws nothing beside what the last step did", async () => {
    await render(<ThreadRail step={step} />);
    expect(container.querySelector("[data-thread-line]")).toBeNull();
    await render(<ThreadRail step={{ ...step, last: false }} />);
    expect(container.querySelector("[data-thread-line]")).not.toBeNull();
  });
});
