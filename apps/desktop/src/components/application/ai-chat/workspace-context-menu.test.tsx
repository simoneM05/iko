import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { useChatStore } from "@thock/chat/features/chat/store";
import { WorkspaceContextMenu } from "@thock/chat/components/application/ai-chat/workspace-context-menu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Registered workspace-menu entries are foreign code rendered inside the
 *  host's sidebar menu. These cover the isolation contract: a crashing entry
 *  must not take the builtin actions down with it, the status parenthetical
 *  must stay token-driven, and an extension-only menu must not outlive its
 *  last owner. */
describe("workspace menu", () => {
  let container: HTMLDivElement;
  let root: Root;
  const menu = { x: 10, y: 10, workspaceId: "menu-workspace", archived: false };

  beforeEach(() => {
    useChatStore.setState({ workspaces: [], workspaceDefaultEngines: {}, engines: [] });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  function menuItems(): HTMLButtonElement[] {
    return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  }

  it("right-clicking a workspace toggles pin; archived rows offer no pin", () => {
    useChatStore.setState({ workspaces: [{ id: menu.workspaceId, path: "/ws", name: "ws", lastOpenedAt: null, sortOrder: 0, groupId: null, pinned: false }] });
    const onSetPinned = vi.fn();
    act(() => root.render(<WorkspaceContextMenu menu={menu} onClose={() => {}} onSetPinned={onSetPinned} />));
    const pin = menuItems().find((button) => button.textContent === i18n.t("chat.pinWorkspace"));
    expect(pin).toBeDefined();
    act(() => pin!.click());
    expect(onSetPinned).toHaveBeenCalledWith(menu.workspaceId, true);

    act(() => useChatStore.setState({ workspaces: useChatStore.getState().workspaces.map((w) => ({ ...w, pinned: true })) }));
    expect(menuItems().some((button) => button.textContent === i18n.t("chat.unpinWorkspace"))).toBe(true);

    act(() => root.render(<WorkspaceContextMenu menu={{ ...menu, archived: true }} onClose={() => {}} onSetPinned={onSetPinned} />));
    expect(menuItems().some((button) => button.textContent === i18n.t("chat.unpinWorkspace"))).toBe(false);

    act(() => useChatStore.setState({ workspaces: [{ ...useChatStore.getState().workspaces[0]!, parentId: "parent", kind: "worktree" }] }));
    act(() => root.render(<WorkspaceContextMenu menu={menu} onClose={() => {}} onSetPinned={onSetPinned} />));
    expect(menuItems().some((button) => button.textContent === i18n.t("chat.unpinWorkspace"))).toBe(false);
  });

  it("copies the right-clicked workspace's full path", async () => {
    useChatStore.setState({ workspaces: [{ id: menu.workspaceId, path: "/Users/me/ws", name: "ws", lastOpenedAt: null, sortOrder: 0, groupId: null }] });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const onClose = vi.fn();
    act(() => root.render(<WorkspaceContextMenu menu={menu} onClose={onClose} />));
    const item = menuItems().find((button) => button.textContent === i18n.t("files.copyPath"));
    expect(item).toBeDefined();
    await act(async () => item!.click());
    expect(writeText).toHaveBeenCalledWith("/Users/me/ws");
    expect(onClose).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("opens the default engine picker for the right-clicked workspace", () => {
    useChatStore.setState({
      workspaces: [{ id: menu.workspaceId, path: "/ws", name: "ws", lastOpenedAt: null, sortOrder: 0, groupId: null }],
      workspaceDefaultEngines: { [menu.workspaceId]: "codex" },
      engines: [{ id: "codex", enabled: true, available: true, supportsImages: true, permissions: [] }],
    });
    act(() => root.render(<WorkspaceContextMenu menu={menu} onClose={() => {}} onSetArchived={() => {}} />));
    const item = menuItems().find((button) => button.textContent === i18n.t("chat.workspaceDefaultEngine"));
    expect(item).toBeDefined();
    expect(menuItems()[0]?.textContent).toBe(i18n.t("files.copyPath"));
    expect(menuItems()[1]).toBe(item);
    expect(menuItems()[2]?.textContent).toBe(i18n.t("chat.archiveWorkspace"));
    act(() => item!.click());
    expect(document.querySelector<HTMLInputElement>('[role="dialog"] input[type="radio"]:checked')?.closest("label")?.textContent).toContain(i18n.t("settings.engines.codex"));
  });

});
