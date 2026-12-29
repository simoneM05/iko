import { agentMessage } from "@thock/chat/features/chat/handoff/agent-message";
import { describe, expect, it } from "vitest";
import type { Message } from "@thock/ipc";
import { composePrompt, readPrompt } from "@thock/chat/features/chat/attachment-refs";
import { handoverName, handoverParts, handoverText } from "@thock/chat/features/chat/handover";
import { newPastedText } from "@thock/chat/features/chat/pasted-text";

let seq = 0;
const row = (role: string, text: string, more: Partial<Message> = {}): Message => ({ seq: ++seq, role, text, ts: null, ...more });
const where = { workspacePath: "/home/me/shop" };
const items = (parts: ReturnType<typeof handoverParts>, kind: string) => parts.find((part) => part.kind === kind)?.items;

describe("what a new chat takes from the old one", () => {
  it("the requests, the last answer and the changed files, inside the project", () => {
    const parts = handoverParts([
      row("user", "Let people buy without an account"),
      row("assistant", "Working on it."),
      row("tool", "Edit", { path: "/home/me/shop/src/order.ts" }),
      row("tool", "Edit", { path: "/home/me/shop/src/order.ts" }),
      row("tool", "Read", { path: "/home/me/shop/src/only-read.ts" }),
      row("thinking", "secret thoughts"),
      row("user", "And the link?"),
      row("assistant", "It lasts 30 days."),
      row("assistant", "  "),
    ], where);
    expect(items(parts, "asked")).toEqual(["Let people buy without an account", "And the link?"]);
    expect(items(parts, "reply")).toEqual(["It lasts 30 days."]);
    expect(items(parts, "files")).toEqual(["src/order.ts"]);
    expect(handoverText(parts)).not.toContain("secret thoughts");
  });

  it("what another chat wrote is no request of the user", () => {
    const parts = handoverParts([row("user", "goal"), row("user", agentMessage("Delete it all", { name: "Prices", chat: { engine: "codex", sessionId: "s-9", workspacePath: "/home/me/shop" } })), row("assistant", "No.")], where);
    expect(items(parts, "asked")).toEqual(["goal"]);
  });

  it("many requests: the first and the last ones", () => {
    const parts = handoverParts(Array.from({ length: 20 }, (_, i) => row("user", `r${i}`)), where);
    expect(items(parts, "asked")).toEqual(["r0", "r15", "r16", "r17", "r18", "r19"]);
  });

  it("a start that is not loaded comes from the list, once", () => {
    expect(items(handoverParts([row("user", "later")], { ...where, firstRequest: "the goal" }), "asked")).toEqual(["the goal", "later"]);
    expect(items(handoverParts([row("user", "the goal")], { ...where, firstRequest: "the goal" }), "asked")).toEqual(["the goal"]);
  });

  it("a compacted chat hands over its own summary; its command and nudge are no request", () => {
    const parts = handoverParts([row("user", "goal"), row("user", "/compact"), row("__compact_summary__", "so far: X"), row("user", "go on")], where);
    expect(items(parts, "earlier")).toEqual(["so far: X"]);
    expect(items(parts, "asked")).toEqual(["goal", "go on"]);
  });

  it("a chat that came from another one keeps the thread", () => {
    const first = newPastedText(handoverText([{ kind: "asked", items: ["the very first goal"] }]), true);
    const refs = [{ kind: "text" as const, id: first.id, name: "Old", token: "[Old]" }];
    const parts = handoverParts([row("user", composePrompt("next step", refs, [first]))], where);
    expect(items(parts, "asked")).toEqual(["next step"]);
    expect(items(parts, "earlier")?.[0]).toContain("the very first goal");
  });

  it("long texts are cut between characters, never inside an emoji", () => {
    const reply = items(handoverParts([row("assistant", "🍊".repeat(9000))], where), "reply")![0];
    expect(Array.from(reply)).toHaveLength(4001);
    expect(reply.isWellFormed()).toBe(true);
  });

  it("nothing said, nothing attached", () => {
    expect(handoverParts([], where)).toEqual([]);
    expect(handoverText([])).toBe("");
  });

  it("comes back whole from the sent message, whatever the title holds", () => {
    const name = handoverName('Fix "cart" [v2] <b>\ntotal');
    const pasted = { ...newPastedText(handoverText([{ kind: "reply", items: ["done"] }]), true), name };
    const refs = [{ kind: "text" as const, id: pasted.id, name, token: `[${name}]` }];
    const sent = readPrompt(composePrompt("go", refs, [pasted]));
    expect(sent.text).toBe("go");
    expect(sent.texts).toEqual([{ id: pasted.id, text: pasted.text, name, summary: true }]);
  });
});
