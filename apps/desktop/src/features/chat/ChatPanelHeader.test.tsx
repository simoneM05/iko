import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Keep the panel implementations (which reach for IPC on mount) out of jsdom.
vi.mock("@thock/terminal/features/open-app/HeaderOpenActions", () => ({ HeaderOpenActions: () => null }));
vi.mock("@thock/terminal/features/launch-script/LaunchScriptActions", () => ({ LaunchScriptActions: () => null }));
vi.mock("@thock/files/features/files/FilesPanel", () => ({ FilesPanel: () => null }));
vi.mock("@thock/git/features/git/ChangesPanel", () => ({ ChangesPanel: () => null }));

import "@thock/i18n";
import { ChatPanelHeader } from "@thock/chat/features/chat/ChatPanelHeader";
// Side-effect import: registers the builtin files/changes tabs.
import "@thock/chat/features/chat/panel-tabs";

// React 18's act() requires this flag to be set by the test environment.
declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no ResizeObserver; PillTabList measures its selection thumb with it.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

describe("ChatPanelHeader pills", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onPanelTabChange = vi.fn();

  function header(panelTab = "files"): ReactNode {
    return (
      <ChatPanelHeader
        workspacePath="/tmp/ws"
        panelTab={panelTab}
        onPanelTabChange={onPanelTabChange}
        panelCollapsed={false}
        onTogglePanelCollapsed={() => {}}
        panelWidth={300}
        panelHeaderRef={{ current: null }}
        dragging={null}
      />
    );
  }

  beforeEach(() => {
    onPanelTabChange.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  function pillByText(text: string): HTMLButtonElement | null {
    return (
      Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
        (button) => button.textContent === text,
      ) ?? null
    );
  }

  it("keeps icon + label for builtin tabs", () => {
    act(() => {
      root.render(header());
    });
    const files = pillByText("Files");
    expect(files?.querySelector("svg")).not.toBeNull();
    expect(pillByText("Changes")?.textContent).toBe("Changes");
  });
});
