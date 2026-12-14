import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RELEASE_NOTES_TAB_KEY, useReleaseNotesTabStore } from "@thock/workbench/features/update/notes-tab";
import i18n from "@thock/i18n";
import { useChatStore } from "@thock/chat/features/chat/store";
import { useChatTabs, type UseChatTabsResult } from "@thock/chat/features/chat/use-chat-tabs";
import type { SessionTabItem } from "@thock/chat/features/chat/components/SessionTab";

/**
 * Center tab strip: the release-notes tab and bulk close handling.
 */

// React 18's act() requires this flag to be set by the test environment.
declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function Probe() {
  const {
    tabItems,
    activeTabKey,
    notesOpen,
    notesActive,
  } = useChatTabs({ setDialog: () => {} });
  // Only the release-notes tab carries the unread mark; the tab strip renders the
  // shared SessionTabItem, so the test reads it the same way.
  const notesTab: SessionTabItem | undefined = tabItems.find(
    (item) => item.key === RELEASE_NOTES_TAB_KEY,
  );
  const notesUnread = notesTab?.unread ?? "";
  return (
    <div>
      <span data-testid="keys">{tabItems.map((item) => item.key).join(",")}</span>
      <span data-testid="labels">{tabItems.map((item) => item.label).join("|")}</span>
      <span data-testid="active">{activeTabKey ?? ""}</span>
      <span data-testid="notes-open">{String(notesOpen)}</span>
      <span data-testid="notes-active">{String(notesActive)}</span>
      <span data-testid="notes-unread">{notesUnread}</span>
    </div>
  );
}

function text(id: string): string {
  return document.querySelector(`[data-testid="${id}"]`)?.textContent ?? "";
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  useChatStore.setState({
    active: null,
    openTabs: [],
    sessions: [],
    unseen: {},
    streamingByKey: {},
  });
  useReleaseNotesTabStore.setState({ open: false, active: false, unreadVersion: undefined });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useReleaseNotesTabStore.setState({ open: false, active: false });
});

function render() {
  act(() => root.render(<Probe />));
}

describe("useChatTabs release-notes tab", () => {
  it("shows no tab when nothing is open", () => {
    render();
    expect(text("keys")).toBe("");
    expect(text("active")).toBe("");
  });

  it("shows the auto-opened release-notes tab last and routes the active key to it", () => {
    useReleaseNotesTabStore.setState({ open: true, active: true });
    render();
    expect(text("keys")).toBe(RELEASE_NOTES_TAB_KEY);
    expect(text("notes-open")).toBe("true");
    expect(text("notes-active")).toBe("true");
    expect(text("active")).toBe(RELEASE_NOTES_TAB_KEY);
  });

  it("marks the release-notes tab unread until the user closes it", () => {
    // First launch after an upgrade (upgrade-announcement.ts): the tab is marked
    // unread; closing it marks it read.
    useReleaseNotesTabStore.getState().announceNewVersion("1.0.9");
    render();
    expect(text("notes-unread")).toBe(i18n.t("changelog.newVersion"));

    act(() => {
      useReleaseNotesTabStore.getState().close();
    });
    expect(text("notes-unread")).toBe("");
    expect(text("keys")).toBe("");
  });
});

describe("batch tab close handlers", () => {
  let handlersRef: { current: UseChatTabsResult | null } = { current: null };

  function HandlersProbe() {
    handlersRef.current = useChatTabs({ setDialog: () => {} });
    return null;
  }

  it("closes tabs to the left and to the right of target session tab", () => {
    useChatStore.setState({
      openTabs: [
        { engine: "claude", sessionId: "1", workspacePath: "/w" },
        { engine: "claude", sessionId: "2", workspacePath: "/w" },
        { engine: "claude", sessionId: "3", workspacePath: "/w" },
      ],
      active: { engine: "claude", sessionId: "2", workspacePath: "/w" },
    });

    act(() => root.render(<HandlersProbe />));
    expect(handlersRef.current?.tabItems.map((t) => t.key)).toEqual([
      "claude/1",
      "claude/2",
      "claude/3",
    ]);

    // Close tabs to the left of s2 -> s1 is closed
    act(() => {
      handlersRef.current?.handleTabCloseLeft("claude/2");
    });
    expect(useChatStore.getState().openTabs.map((t) => t.sessionId)).toEqual(["2", "3"]);

    // Close tabs to the right of s2 -> s3 is closed
    act(() => {
      handlersRef.current?.handleTabCloseRight("claude/2");
    });
    expect(useChatStore.getState().openTabs.map((t) => t.sessionId)).toEqual(["2"]);
  });

  it("close inactive preserves the specified target tab", () => {
    useChatStore.setState({
      openTabs: [
        { engine: "claude", sessionId: "1", workspacePath: "/w" },
        { engine: "claude", sessionId: "2", workspacePath: "/w" },
        { engine: "claude", sessionId: "3", workspacePath: "/w" },
      ],
      active: { engine: "claude", sessionId: "1", workspacePath: "/w" },
    });

    act(() => root.render(<HandlersProbe />));

    // Right-clicked s3 to close inactive (others) -> s3 is preserved even though active was s1
    act(() => {
      handlersRef.current?.handleTabCloseInactive("claude/3");
    });
    expect(useChatStore.getState().openTabs.map((t) => t.sessionId)).toEqual(["3"]);
  });
  it("does not close tabs when the target tab is not found in openTabs", () => {
    useChatStore.setState({
      openTabs: [
        { engine: "claude", sessionId: "1", workspacePath: "/w" },
        { engine: "claude", sessionId: "2", workspacePath: "/w" },
      ],
      active: { engine: "claude", sessionId: "1", workspacePath: "/w" },
    });

    act(() => root.render(<HandlersProbe />));

    act(() => {
      handlersRef.current?.handleTabCloseInactive("claude/non-existent");
    });
    // Defensive guard: must not degrade to Close All
    expect(useChatStore.getState().openTabs.map((t) => t.sessionId)).toEqual(["1", "2"]);
  });
});

/** The branch tab's title.
 *
 *  A fork is **written to disk on click**: the backend writes the inherited
 *  transcript and registers the `sessions` row inside `fork_session`, so the
 *  branch tab has meta from the moment it appears, and its title comes from
 *  `customTitle` (the backend-stored "<source title> (fork #N)"; the number must
 *  be deduplicated and the suffix is language-neutral, so the backend builds it;
 *  the old frontend-built "· branch" suffix is gone). */
describe("useChatTabs branch tab label", () => {
  const BRANCH = {
    engine: "claude",
    sessionId: "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
    workspacePath: "/ws",
  };

  it("distinguishes an indexed chat with no title from a pending tab", () => {
    useChatStore.setState({
      openTabs: [BRANCH, { ...BRANCH, sessionId: null }],
      sessions: [{
        ...BRANCH, title: "", customTitle: null, preview: "", messageCount: 1,
        pinned: false, createdAt: null, updatedAt: null, filePath: "", fileSize: 1, fileMtimeMs: 1,
      }],
    });
    render();
    expect(text("labels")).toBe(`${i18n.t("chat.untitledSession")}|${i18n.t("chat.newChat")}`);
  });

  it("uses the branch title the backend stored, not New chat", () => {
    useChatStore.setState({
      openTabs: [BRANCH],
      sessions: [
        {
          engine: "claude",
          sessionId: BRANCH.sessionId,
          workspacePath: "/ws",
          title: "Math",
          // The backend builds `<source title> (fork #N)` and writes it to custom_title.
          customTitle: "Math (fork #1)",
        } as never,
      ],
    });
    render();

    // customTitle wins over title (otherwise the source session's name would show
    // and nobody could tell this is a branch).
    expect(text("labels")).toBe("Math (fork #1)");
    expect(text("labels")).not.toBe(i18n.t("chat.newChat"));
  });
});
