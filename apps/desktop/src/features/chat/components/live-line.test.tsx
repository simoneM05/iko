import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@thock/ipc";
import i18n from "@thock/i18n";
import { LiveLine } from "@thock/chat/features/chat/components/LiveLine";
import { EMPTY_SESSION, type SessionState } from "@thock/chat/features/chat/store/stream";
import { StatusMark } from "@thock/ui/kit/primitives";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASK: Message = { seq: 1, role: "user", text: "Fix it", ts: null };
const row = (role: string, text: string, more: Partial<Message> = {}): Message => ({ seq: 2, role, text, ts: null, ...more });

describe("LiveLine", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  const show = (more: Partial<SessionState>) =>
    act(() => root.render(<LiveLine session={{ ...EMPTY_SESSION, streaming: true, turnStartedAt: Date.now() - 5000, ...more }} />));
  const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  const label = () => container.querySelector('[role="status"]')?.textContent;
  const moving = () => container.querySelector(".bui-agent-thinking-dot") !== null;

  it("says what the agent does, without flickering on quick calls", () => {
    show({ messages: [ASK] });
    expect(label()).toBe("Waiting for the model");
    show({ messages: [ASK, row("tool", "Read")] });
    pass(200);
    expect(label()).toBe("Waiting for the model");
    show({ messages: [ASK, row("tool", "Bash")] });
    pass(500);
    expect(label()).toBe("Running a command");
    expect(moving()).toBe(true);
  });

  it("announces the words only, not the time that goes on", () => {
    show({ messages: [ASK] });
    expect(container.textContent).toMatch(/5\.\d+s/);
    expect(label()).not.toMatch(/\d/);
  });

  it("stands still at once for a retry and for a question", () => {
    show({ messages: [ASK] });
    show({ messages: [ASK], retry: { attempt: 2, max: 5, message: "HTTP 502" } });
    expect(label()).toBe("Retrying 2/5");
    expect(moving()).toBe(false);
    show({ messages: [ASK, row("question", "", { question: { requestId: "q", runId: "r", questions: [], status: "pending" } })] });
    expect(label()).toBe("Waiting for you");
    expect(moving()).toBe(false);
  });

  it("says when the model has been silent for two minutes, and forgets it at the next word", () => {
    show({ messages: [ASK] });
    pass(120_000);
    expect(label()).toBe("No output for 2 minutes");
    expect(moving()).toBe(false);
    show({ messages: [ASK, row("assistant", "Here", { live: true })] });
    pass(500);
    expect(label()).toBe("Writing");
    expect(moving()).toBe(true);
  });

  it("does not call a long command silent", () => {
    show({ messages: [ASK, row("tool", "Bash")] });
    pass(300_000);
    expect(label()).toBe("Running a command");
  });

  it("marks what is at work elsewhere without moving", () => {
    act(() => root.render(<StatusMark status="working" label="Working" />));
    expect(container.querySelector("[data-working]")?.getAttribute("aria-label")).toBe("Working");
    expect(container.querySelector("[class*=animate-]")).toBeNull();
  });
});
