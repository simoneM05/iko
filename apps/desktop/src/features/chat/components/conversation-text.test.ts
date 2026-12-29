import { agentMessage } from "@thock/chat/features/chat/handoff/agent-message";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ipc, type Message } from "@thock/ipc";
import { ARRIVAL_ROLE } from "@thock/chat/features/chat/arrivals";
import { answerText, chatText, earlierMessages, questionAndAnswer, turnCommands } from "@thock/chat/features/chat/components/conversation-text";
import { forkOrigin, rememberFork } from "@thock/chat/features/chat/fork-origin";

const m = (seq: number, role: string, text: string, extra: Partial<Message> = {}): Message => ({ seq, role, text, ts: null, ...extra });
const CHAT = [
  m(1, "user", "Older"), m(2, "assistant", "Yes"),
  m(3, "user", "Fix it 🙂"),
  m(4, "assistant", "I look"),
  m(5, "tool", "Bash", { args: { command: "ls -la" } }),
  m(6, "tool", "Read", { path: "/a.ts" }),
  m(7, "tool", "Bash", { args: { command: "npm test" } }),
  m(8, "assistant", "It was | a **pipe**."),
];

describe("what gets copied", () => {
  it("takes the answer without the steps before it", () => {
    expect(answerText(CHAT, CHAT[7])).toBe("It was | a **pipe**.");
    expect(questionAndAnswer(CHAT, CHAT[7])).toBe("Fix it 🙂\n\nIt was | a **pipe**.");
    expect(turnCommands(CHAT, CHAT[7])).toBe("ls -la\nnpm test");
    expect(turnCommands(CHAT, CHAT[1])).toBe("");
  });

  it("stops at what came in after an answer, not at what came in while it worked", () => {
    const chat = [...CHAT, m(9, ARRIVAL_ROLE, "From outside"), m(10, "assistant", "Seen")];
    expect(answerText(chat, chat[9])).toBe("Seen");
    expect(questionAndAnswer(chat, chat[9])).toBe("Seen");
    expect(turnCommands(chat, chat[9])).toBe("");
    const working = [...CHAT.slice(0, 7), m(8, ARRIVAL_ROLE, "From outside"), m(9, "assistant", "Done")];
    expect(questionAndAnswer(working, working[8])).toBe("Fix it 🙂\n\nDone");
    expect(turnCommands(working, working[8])).toBe("ls -la\nnpm test");
  });

  it("writes who said what in the whole chat, without tools", () => {
    expect(chatText(CHAT, "You", "Claude")).toBe(
      "**You**\n\nOlder\n\n**Claude**\n\nYes\n\n**You**\n\nFix it 🙂\n\n**Claude**\n\nI look\n\nIt was | a **pipe**.");
  });

  it("gives the words of another chat to that chat, not to the user", () => {
    const sent = agentMessage("They changed.", { name: "Prices", chat: { engine: "codex", sessionId: "s-9", workspacePath: "/home/me/shop" } });
    expect(chatText([m(1, "user", sent), m(2, "assistant", "Seen")], "You", "Claude")).toBe("**Prices**\n\nThey changed.\n\n**Claude**\n\nSeen");
  });

  it("reads the older pages in order and stops when they do not go back", async () => {
    const load = vi.spyOn(ipc, "loadSessionPage")
      .mockResolvedValueOnce({ messages: [m(5, "user", "b")], nextBefore: 5 } as never)
      .mockResolvedValueOnce({ messages: [m(1, "user", "a")], nextBefore: 5 } as never);
    expect((await earlierMessages("claude", "s", 9)).map((x) => x.text)).toEqual(["a", "b"]);
    expect(load).toHaveBeenCalledTimes(2);
    load.mockRestore();
  });
});

describe("fork origin", () => {
  beforeEach(() => localStorage.clear());
  const origin = { engine: "claude", sessionId: "old", workspacePath: "/ws", lastSeq: 4 };
  const session = (sessionId: string) => ({ engine: "claude", sessionId, workspacePath: "/ws" });

  it("is remembered per chat", () => {
    rememberFork("new", origin);
    expect(forkOrigin(session("new"))).toEqual(origin);
    expect(forkOrigin(session("old"))).toBeNull();
    expect(forkOrigin(null)).toBeNull();
  });

  it.each(["[]", "nope", '{"new":{"lastSeq":"x"}}'])("survives damaged storage: %s", (raw) => {
    localStorage.setItem("thock.fork-origins:v1", raw);
    expect(forkOrigin(session("new"))).toBeNull();
  });
});
