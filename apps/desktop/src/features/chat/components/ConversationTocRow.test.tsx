import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "@thock/i18n";
import { ConversationToc } from "@thock/chat/features/chat/components/ConversationToc";

// The index of a conversation lives in its pane's header (the tab row), not
// over the messages; without a header it falls back to the top right corner.
const turns = [
  { id: "t1", text: "First prompt" },
  { id: "t2", text: "Second prompt" },
  { id: "t3", text: "Third prompt" },
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const toc = <ConversationToc turns={turns} activeTurnId="t2" onJumpToTurn={() => {}} />;

describe("ConversationToc placement", () => {
  it("goes into its pane's header slot, not over the messages", async () => {
    await act(async () =>
      root.render(
        <div data-split-pane="p1">
          <div data-tab-row="p1">
            <div data-pane-tools="" />
          </div>
          <div data-testid="messages">{toc}</div>
        </div>,
      ),
    );
    const slot = container.querySelector("[data-pane-tools]")!;
    expect(slot.querySelector("nav button")).not.toBeNull();
    expect(container.querySelector('[data-testid="messages"] nav')).toBeNull();
  });

  it("stays over the messages when the pane has no header", async () => {
    await act(async () =>
      root.render(
        <div data-split-pane="p1">
          <div data-testid="messages">{toc}</div>
        </div>,
      ),
    );
    expect(container.querySelector('[data-testid="messages"] nav button')).not.toBeNull();
  });

  it("shows nothing under three turns", async () => {
    await act(async () =>
      root.render(
        <div data-split-pane="p1">
          <div data-pane-tools="" />
          <ConversationToc turns={turns.slice(0, 2)} activeTurnId="t2" onJumpToTurn={() => {}} />
        </div>,
      ),
    );
    expect(container.querySelector("nav")).toBeNull();
  });
});
