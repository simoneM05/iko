import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { MessageQueue } from "@thock/chat/components/application/ai-chat/message-queue";
import { attachmentLabels, attachmentRefs, composePrompt } from "@thock/chat/features/chat/attachment-refs";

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
  it("says it is paused, with Resume, only after a stop", async () => {
    await render();
    expect(container.textContent).not.toContain("Paused");
    const onResume = vi.fn();
    await render({ onResume });
    expect(container.textContent).toContain("Paused");
    await act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === "Resume")!.click());
    expect(onResume).toHaveBeenCalledOnce();
  });

  it("offers send-now per row and reports the row it belongs to", async () => {
    const onSendNow = vi.fn();
    await render({ onSendNow });

    const rows = [...container.querySelectorAll("button[aria-label='Send']")];
    expect(rows).toHaveLength(2);

    // Newest first: the top row is the second message.
    await act(async () => {
      rows[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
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

    // Newest first: the top row cannot go up, the bottom row cannot go down.
    expect(up[0].disabled).toBe(true);
    expect(down[0].disabled).toBe(false);
    expect(up[1].disabled).toBe(false);
    expect(down[1].disabled).toBe(true);

    await act(async () => {
      down[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onMove).toHaveBeenCalledWith("q-2", "down");

    await act(async () => {
      up[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onMove).toHaveBeenLastCalledWith("q-1", "up");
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
