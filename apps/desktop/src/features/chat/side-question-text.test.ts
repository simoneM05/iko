// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Message } from "@thock/ipc";
import { composePrompt } from "@thock/chat/features/chat/attachment-refs";
import { newPastedText } from "@thock/chat/features/chat/pasted-text";
import { conversationText } from "@thock/chat/features/chat/side-question-text";

const row = (seq: number, role: string, text: string, more: Partial<Message> = {}) => ({ seq, role, text, ts: null, ...more }) as Message;

describe("a chat in words", () => {
  it("has what was said and done, not the thoughts", () => {
    const text = conversationText([
      row(1, "user", "fix the icons"),
      row(2, "thinking", "secret"),
      row(3, "tool", "Bash", { args: { command: "ls" }, result: "menu.ts" }),
      row(4, "assistant", "Icons fixed"),
    ]);
    expect(text).toBe('User: fix the icons\n\nTool Bash: {"command":"ls"}\nResult: menu.ts\n\nAssistant: Icons fixed');
  });

  it("reads what was attached to a message, without the tags", () => {
    const log = { ...newPastedText("line one\nline two"), name: "Log" };
    const prompt = composePrompt("why? [Log]", [{ kind: "text", id: log.id, name: "Log", token: "[Log]" }], [log]);
    const text = conversationText([row(1, "user", prompt)]);
    expect(text).toContain('[Attached "Log"]\nline one\nline two');
    expect(text).not.toContain("<pasted_text");
  });

  it("starts from the summary of a compacted chat", () => {
    const text = conversationText([row(1, "__compact_summary__", "Intro\nSummary:\nThe menu is done."), row(2, "user", "/compact"), row(3, "user", "next")]);
    expect(text).toBe("Summary of what came before:\nThe menu is done.\n\nUser: next");
  });

  it("when it is too long keeps the end, and says how the chat began", () => {
    const rows = [row(1, "user", "the goal"), ...Array.from({ length: 50 }, (_, i) => row(i + 2, "assistant", `step ${i} ${"x".repeat(100)}`))];
    const text = conversationText(rows, undefined, 1_000);
    expect(text).toMatch(/^The chat began with this request.*\nthe goal\n\n/);
    expect(text).toContain("step 49");
    expect(text).not.toContain("step 1 ");
    expect(text.length).toBeLessThan(1_200);
  });

  it("knows how it began also when the start is not loaded", () => {
    expect(conversationText([row(9, "assistant", "done")], "the goal")).toContain("the goal");
  });

  it("cuts one message bigger than everything, from its start", () => {
    const text = conversationText([row(1, "assistant", `${"a".repeat(500)}END`)], undefined, 100);
    expect(text).toMatch(/^…a+END$/);
  });

  it("is empty when nothing was said", () => {
    expect(conversationText([row(1, "thinking", "hm")], "the goal")).toBe("");
  });
});
