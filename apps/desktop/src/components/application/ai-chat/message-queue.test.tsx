import { agentMessage } from "@thock/chat/features/chat/handoff/agent-message";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { MessageQueue, QueueSummary } from "@thock/chat/components/application/ai-chat/message-queue";
import { attachmentLabels, attachmentRefs, composePrompt, readPrompt } from "@thock/chat/features/chat/attachment-refs";

// React's act() environment flag — a well-known global the runtime can't
// validate, so a named cast with no narrowing is the right boundary.
const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;

const QUEUE = [
  { id: "q-1", text: "first", images: [], queuedAt: 0 },
  { id: "q-2", text: "second", images: [], queuedAt: 1 },
];

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function render(props: Partial<Parameters<typeof MessageQueue>[0]> = {}) {
  return act(async () => {
    root.render(
      <MessageQueue queue={QUEUE} onRemove={() => {}} {...props} />,
    );
  });
}

describe("MessageQueue", () => {
  it("says how many wait, and that they are paused only after a stop", async () => {
    const summary = (props: Partial<Parameters<typeof QueueSummary>[0]>) =>
      act(async () => root.render(<QueueSummary count={2} {...props} />));
    await summary({ count: 0 });
    expect(container.textContent).toBe("");
    await summary({});
    expect(container.textContent).toBe("2 queued");
    const onResume = vi.fn();
    const onClear = vi.fn();
    await summary({ onResume, onClear });
    expect(container.textContent).toContain("Paused, 2 queued");
    await act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === "Resume")!.click());
    expect(onResume).toHaveBeenCalledOnce();
    await act(async () => container.querySelector<HTMLButtonElement>("button[aria-label='Clear all']")!.click());
    expect(onClear).toHaveBeenCalledOnce();
    // A single message has its own way out of the queue.
    await summary({ count: 1, onClear });
    expect(container.querySelector("button")).toBeNull();
  });

  it("offers no way to hand over what needs a turn of its own", async () => {
    const props = { onSendNow: () => {}, needsOwnTurn: (item: { id: string }) => item.id === "q-1" };
    await render({ ...props, steerKeys: "Ctrl X S" });
    expect(container.querySelectorAll("button[aria-label^='Send without stopping']")).toHaveLength(1);
    await render(props);
    expect(container.querySelectorAll("button[aria-label='Send']")).toHaveLength(2);
  });

  it("says which one did not leave, and why", async () => {
    await render({ queue: [{ ...QUEUE[0]!, refused: "chat.compactPlainOnly" }] });
    expect(container.querySelector(`[title="${i18n.t("chat.compactPlainOnly")}"]`)?.textContent).toBe(i18n.t("chat.queueRefused"));
  });

  it("offers send-now per row and reports the row it belongs to", async () => {
    const onSendNow = vi.fn();
    await render({ onSendNow });

    const rows = [...container.querySelectorAll("button[aria-label='Send']")];
    expect(rows).toHaveLength(2);

    // In the order they leave: the bottom row is the second message.
    await act(async () => {
      rows[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onSendNow).toHaveBeenCalledWith("q-2");
  });

  it("moves a row one step in the direction its arrow names", async () => {
    const onMove = vi.fn();
    await render({ onMove });

    const up = [...container.querySelectorAll<HTMLButtonElement>("button[aria-label='Move up']")];
    const down = [...container.querySelectorAll<HTMLButtonElement>("button[aria-label='Move down']")];
    expect(up).toHaveLength(2);
    expect(down).toHaveLength(2);

    // The next to leave is on top: it cannot go up, the last cannot go down.
    expect(up[0].disabled).toBe(true);
    expect(down[0].disabled).toBe(false);
    expect(up[1].disabled).toBe(false);
    expect(down[1].disabled).toBe(true);

    await act(async () => {
      down[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onMove).toHaveBeenCalledWith("q-1", "down");

    await act(async () => {
      up[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onMove).toHaveBeenLastCalledWith("q-2", "up");
  });

  it("leaves the reorder arrows out when a single message is queued", async () => {
    await render({ onMove: () => {}, queue: [QUEUE[0]] });

    expect(container.querySelectorAll("button[aria-label='Move up']")).toHaveLength(0);
    expect(container.querySelectorAll("button[aria-label='Move down']")).toHaveLength(0);
  });

  it("leaves the row actions out when the caller cannot send now", async () => {
    await render();

    expect(container.querySelectorAll("button[aria-label='Send']")).toHaveLength(0);
    expect(container.querySelectorAll("button[aria-label='Remove from queue']")).toHaveLength(2);
  });

  describe("changing a message", () => {
    const type = (text: string) => act(async () => {
      const field = container.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const press = (key: string, more: KeyboardEventInit = {}) => act(async () => {
      container.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }));
    });
    const editing = [{ ...QUEUE[0], editing: "first" }, QUEUE[1]];

    it("opens with a click on its text, with what was typed", async () => {
      const onEdit = vi.fn();
      await render({ onEdit, onRewrite: () => {} });
      await act(async () => container.querySelector<HTMLButtonElement>("button[title='first']")!.click());
      expect(onEdit).toHaveBeenCalledWith("q-1", "first");
    });

    it("names the chat a message is from, and leaves its words as they are", async () => {
      const text = agentMessage("They changed.", { name: "Prices", chat: { engine: "codex", sessionId: "s-9", workspacePath: "/home/me/shop" } });
      await render({ queue: [{ ...QUEUE[0], text }], onEdit: vi.fn(), onRewrite: () => {} });
      expect(container.textContent).toContain("Prices");
      expect(container.textContent).toContain("They changed.");
      expect(container.textContent).not.toContain("message_from_chat");
      expect(container.querySelector("button[title='They changed.']")).toBeNull();
      expect(container.querySelector("button[aria-label^='Edit']")).toBeNull();
    });

    it("Enter keeps the change, Shift+Enter and an input method do not", async () => {
      const onRewrite = vi.fn();
      const onEdit = vi.fn();
      await render({ queue: editing, onEdit, onRewrite });
      await type("first, but better");
      await press("Enter", { shiftKey: true });
      await press("Enter", { isComposing: true });
      expect(onRewrite).not.toHaveBeenCalled();
      await press("Enter");
      expect(onRewrite).toHaveBeenCalledWith("q-1", "first, but better");
      // Leaving the page now must not hold it again.
      await render({ onEdit, onRewrite });
      expect(onEdit).not.toHaveBeenCalled();
    });

    it("Esc lets it go as it was", async () => {
      const onRewrite = vi.fn();
      const onEdit = vi.fn();
      await render({ queue: editing, onEdit, onRewrite });
      await type("changed");
      await press("Escape");
      expect(onEdit.mock.calls).toEqual([["q-1", null]]);
      expect(onRewrite).not.toHaveBeenCalled();
    });

    it("keeps what was written when another conversation takes the screen", async () => {
      const onEdit = vi.fn();
      await render({ queue: editing, onEdit, onRewrite: () => {} });
      await type("half a");
      await render({ queue: [] });
      expect(onEdit.mock.calls).toEqual([["q-1", "half a"]]);
    });

    it("keeps the attachments", async () => {
      const refs = attachmentRefs({ images: ["/tmp/a.png"], texts: [], files: ["/ws/b.ts"] }, attachmentLabels(i18n.t));
      const onRewrite = vi.fn();
      const item = { id: "q-3", text: composePrompt("Look at [Photo 1]", refs, []), images: ["/tmp/a.png"], queuedAt: 2, editing: "Look at [Photo 1]" };
      await render({ queue: [item], onEdit: () => {}, onRewrite });
      await type("Compare [Photo 1] with the file");
      await press("Enter");
      const sent = readPrompt(onRewrite.mock.calls[0][1]);
      expect(sent).toMatchObject({ text: "Compare [Photo 1] with the file", names: ["Photo 1"], files: ["/ws/b.ts"] });
    });
  });

  it("reads as a sentence: names for the references, no prompt block", async () => {
    const texts = [{ id: "aa", text: "log line" }];
    const refs = attachmentRefs({ images: ["/tmp/a.png"], texts, files: ["/ws/b.ts"] }, attachmentLabels(i18n.t));
    const text = composePrompt("Compare [Photo 1] with [Text 1]", refs, texts);
    await render({ queue: [{ id: "q-3", text, images: ["/tmp/a.png"], queuedAt: 2 }] });

    expect(container.querySelector("[title='Compare Photo 1 with Text 1']")).not.toBeNull();
    expect(container.textContent).not.toContain("attachments id");
    expect(container.querySelector("[aria-label='2 attachments']")).not.toBeNull();
  });
});
