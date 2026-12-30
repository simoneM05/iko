import { agentMessage } from "@thock/chat/features/chat/handoff/agent-message";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { MessageQueue } from "@thock/chat/components/application/ai-chat/message-queue";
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
  const button = (label: string) => [...container.querySelectorAll<HTMLButtonElement>(`button[aria-label^='${label}']`)];

  it("says how many wait, and that they are paused only after a stop", async () => {
    await render();
    expect(container.querySelector("header")!.textContent).toContain("2 queued");
    expect(container.textContent).not.toContain("Paused");
    const onResume = vi.fn();
    const onClear = vi.fn();
    await render({ onResume, onClear });
    expect(container.querySelector("header")!.textContent).toContain("Paused");
    const named = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === text);
    await act(async () => named("Resume")!.click());
    expect(onResume).toHaveBeenCalledOnce();
    await act(async () => named("Clear all")!.click());
    expect(onClear).toHaveBeenCalledOnce();
    // A single message has its own way out of the queue.
    await render({ queue: [QUEUE[0]!], onClear });
    expect(named("Clear all")).toBeUndefined();
  });

  it("closed, still says what leaves next", async () => {
    await render();
    const header = container.querySelector<HTMLButtonElement>("header button")!;
    await act(async () => header.click());
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("ol")).toBeNull();
    expect(header.textContent).toContain("first");
  });

  it("marks the next one, past those that wait for their hour", async () => {
    await render({ queue: [{ ...QUEUE[0]!, sendAt: Date.now() + 3_600_000 }, QUEUE[1]!] });
    const rows = [...container.querySelectorAll("li")];
    expect(rows[0]!.textContent).not.toContain("Next");
    expect(rows[1]!.textContent).toContain("Next");
  });

  it("keeps handing over apart from stopping", async () => {
    const onSteer = vi.fn();
    const onSendNow = vi.fn();
    await render({ running: true, onSteer, onSendNow, steerKeys: "Ctrl X S" });
    await act(async () => button("Give it to the agent now")[1]!.click());
    expect(onSteer).toHaveBeenCalledWith("q-2");
    expect(onSendNow).not.toHaveBeenCalled();
    await act(async () => button("Stop and send")[0]!.click());
    expect(onSendNow).toHaveBeenCalledWith("q-1");
    // Nothing at work: there is nothing to stop, nor anyone to give it to.
    await render({ onSteer, onSendNow });
    expect(button("Give it to the agent now")).toHaveLength(0);
    expect(button("Stop and send")).toHaveLength(0);
    expect(button("Send now")).toHaveLength(2);
  });

  it("offers no way to hand over what needs a turn of its own", async () => {
    await render({ running: true, onSteer: () => {}, onSendNow: () => {}, needsOwnTurn: (item) => item.id === "q-1" });
    expect(button("Give it to the agent now")).toHaveLength(1);
    expect(button("Stop and send")).toHaveLength(2);
  });

  it("says which one did not leave, and why", async () => {
    await render({ queue: [{ ...QUEUE[0]!, refused: "chat.compactPlainOnly" }] });
    expect(container.querySelector(`[title="${i18n.t("chat.compactPlainOnly")}"]`)?.textContent).toBe(i18n.t("chat.queueRefused"));
  });

  it("offers send-now per row and reports the row it belongs to", async () => {
    const onSendNow = vi.fn();
    await render({ onSendNow });

    const rows = [...container.querySelectorAll("button[aria-label='Send now']")];
    expect(rows).toHaveLength(2);

    // In the order they leave: the bottom row is the second message.
    await act(async () => {
      rows[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onSendNow).toHaveBeenCalledWith("q-2");
  });

  it("moves a row with the arrows on its handle, and says where it went", async () => {
    const onMove = vi.fn();
    await render({ onMove });
    const press = (handle: Element, key: string) =>
      act(async () => void handle.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
    const handles = [...container.querySelectorAll("[data-queue-handle]")];
    await press(handles[0]!, "ArrowUp");
    await press(handles[1]!, "ArrowDown");
    expect(onMove).not.toHaveBeenCalled();
    await press(handles[0]!, "ArrowDown");
    expect(onMove).toHaveBeenLastCalledWith("q-1", 1);
    expect(container.querySelector("[aria-live]")!.textContent).toContain("first");
    await press(handles[1]!, "ArrowUp");
    expect(onMove).toHaveBeenLastCalledWith("q-2", 0);
  });

  describe("dragging a row", () => {
    const THREE = [...QUEUE, { id: "q-3", text: "third", images: [], queuedAt: 2 }];
    const pointer = (target: EventTarget, type: string, y: number, pointerType = "mouse") =>
      act(async () => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: 10, clientY: y });
        Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: pointerType }, isPrimary: { value: true } });
        target.dispatchEvent(event);
      });
    const lay = () => container.querySelectorAll("li").forEach((row, index) => {
      Object.defineProperties(row, { offsetTop: { value: index * 34, configurable: true }, offsetHeight: { value: 34, configurable: true } });
    });

    it("puts it where it is let go", async () => {
      const onMove = vi.fn();
      await render({ queue: THREE, onMove });
      lay();
      const row = container.querySelectorAll("[data-queue-row]")[0]!;
      await pointer(row, "pointerdown", 17);
      await pointer(window, "pointermove", 30);
      await pointer(window, "pointermove", 17 + 68);
      expect(row.hasAttribute("data-held")).toBe(true);
      await pointer(window, "pointerup", 17 + 68);
      expect(onMove.mock.calls).toEqual([["q-1", 2]]);
      expect(row.hasAttribute("data-held")).toBe(false);
    });

    it("lets go when a row leaves meanwhile", async () => {
      const onMove = vi.fn();
      await render({ queue: THREE, onMove });
      lay();
      await pointer(container.querySelectorAll("[data-queue-row]")[1]!, "pointerdown", 51);
      await pointer(window, "pointermove", 90);
      await render({ queue: THREE.slice(1), onMove });
      await pointer(window, "pointerup", 90);
      expect(onMove).not.toHaveBeenCalled();
    });

    it("leaves a finger on the text to scroll the list", async () => {
      const onMove = vi.fn();
      await render({ queue: THREE, onMove });
      lay();
      const row = container.querySelectorAll("[data-queue-row]")[0]!;
      await pointer(row, "pointerdown", 17, "touch");
      await pointer(window, "pointermove", 85, "touch");
      await pointer(window, "pointerup", 85, "touch");
      expect(onMove).not.toHaveBeenCalled();
    });
  });

  it("leaves the handle out when a single message is queued", async () => {
    await render({ onMove: () => {}, queue: [QUEUE[0]!] });
    expect(container.querySelector("[data-queue-handle]")).toBeNull();
  });

  it("leaves the row actions out when the caller cannot send now", async () => {
    await render();

    expect(container.querySelectorAll("button[aria-label='Send now']")).toHaveLength(0);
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
