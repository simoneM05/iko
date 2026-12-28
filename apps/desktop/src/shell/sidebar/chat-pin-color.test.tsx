import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import type { SessionMeta } from "@thock/ipc";
import { TooltipProvider } from "@thock/ui/shadcn/tooltip";
import { ThreadContextMenu } from "@thock/chat/components/application/ai-chat/thread-context-menu";
import { CHAT_COLOR_STORAGE_KEY, chatColor, setChatColor } from "@thock/chat/features/chat/chat-color";
import { useChatStore } from "@thock/chat/features/chat/store";
import { ProjectSidebar } from "./ProjectSidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const render = (ui: React.ReactNode) => act(async () => root.render(<TooltipProvider>{ui}</TooltipProvider>));
const forget = () => window.dispatchEvent(new StorageEvent("storage", { key: null }));

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  forget();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("a chat's pin and color", () => {
  it("show in its row, and only there", async () => {
    const noop = () => {};
    const thread = (id: string, extra = {}) => ({ id, label: id, time: "", ...extra });
    await render(
      <ProjectSidebar
        sections={[{ id: null, name: "", repos: [{ id: "w", label: "shop", threads: [thread("claude/a", { pinned: true }), thread("claude/b")] }] }]}
        activeThreadId={null}
        waitingIds={new Set()}
        onThreadSelect={noop} onThreadAction={noop} onCopyThreadId={noop} onNewConversation={noop} onNewInProject={noop}
        onAddProject={noop} onOpenSettingsPage={noop} onOpenSettings={noop} onSetProjectAlias={noop}
        onSetProjectArchived={noop} onSetProjectPinned={noop} onNewWorktree={noop} onDeleteWorktree={noop}
      />,
    );
    const row = (id: string) => container.querySelector<HTMLElement>(`[data-thread-id="${id}"]`)!;
    const pin = `[aria-label="${i18n.t("chat.panes.pinned")}"]`;
    expect(row("claude/a").querySelector(pin)).not.toBeNull();
    expect(row("claude/b").querySelector(pin)).toBeNull();
    await act(async () => setChatColor("claude/b", "green"));
    expect(row("claude/b").dataset.chatColor).toBe("green");
    expect(row("claude/a").dataset.chatColor).toBeUndefined();
    await act(async () => setChatColor("claude/b", null));
    expect(row("claude/b").dataset.chatColor).toBeUndefined();
  });

  it("the menu pins, or unpins one already pinned", async () => {
    const onThreadAction = vi.fn();
    const item = (label: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((el) => el.textContent === label);
    const show = async (pinned: boolean) => {
      await act(async () => useChatStore.setState({ sessions: [{ engine: "claude", sessionId: "a", pinned } as SessionMeta] }));
      return render(<ThreadContextMenu key={String(pinned)} menu={{ x: 1, y: 1, threadId: "claude/a" }} onClose={() => {}} onThreadAction={onThreadAction} />);
    };
    await show(true);
    expect(item(i18n.t("chat.unpinWorkspace"))).toBeDefined();
    await show(false);
    expect(item(i18n.t("chat.color.title"))).toBeDefined();
    await act(async () => item(i18n.t("chat.pinWorkspace"))!.click());
    expect(onThreadAction).toHaveBeenCalledWith("claude/a", "pin");
  });

  it("the color is kept, and a damaged record is not trusted", () => {
    setChatColor("claude/a", "blue");
    forget();
    expect(chatColor("claude/a")).toBe("blue");
    localStorage.setItem(CHAT_COLOR_STORAGE_KEY, '{"claude/a":"url(x)","claude/b":"pink"}');
    forget();
    expect([chatColor("claude/a"), chatColor("claude/b")]).toEqual([null, "pink"]);
  });
});
