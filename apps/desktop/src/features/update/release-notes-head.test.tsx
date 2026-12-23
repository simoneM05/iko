import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@thock/chat/features/chat/split/SplitLayout", () => ({ SplitLayout: () => null }));
vi.mock("@thock/git/features/git/DiffView", () => ({ DiffView: () => null }));

import i18n from "@thock/i18n";
import { ChatCenterPane } from "@thock/chat/features/chat/ChatCenterPane";
import { useReleaseNotesTabStore } from "@thock/workbench/features/update/notes-tab";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Host() {
  const { open, active } = useReleaseNotesTabStore();
  return (
    <ChatCenterPane
      active={null}
      engines={[]}
      workspaces={[]}
      startNewChat={() => {}}
      openFiles={[]}
      activeFilePath={null}
      notesOpen={open}
      notesActive={active}
      diffView={null}
      diffStatus={undefined}
      closeDiff={() => {}}
      fileTabs
      rowEnd={<i data-row-end />}
    />
  );
}

// The notes cover the panes' tab row, and with it the window's buttons.
describe("release notes over the panes", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    useReleaseNotesTabStore.setState({ open: true, active: true, unreadVersion: "0.2.0-rc.8" });
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    await act(async () => root.render(<Host />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("keeps the end of the tab row and a drag area", () => {
    expect(container.querySelector("[data-tauri-drag-region] [data-row-end]")).not.toBeNull();
  });

  it("closes, which also counts as read", async () => {
    const close = container.querySelector<HTMLElement>(`button[aria-label="${i18n.t("common.close")}"]`)!;
    await act(async () => close.click());
    expect(container.querySelector("article")).toBeNull();
    expect(useReleaseNotesTabStore.getState()).toMatchObject({ open: false, active: false, unreadVersion: undefined });
  });
});
