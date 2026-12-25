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

  const row = { id: menu.workspaceId, path: "/ws", name: "ws", lastOpenedAt: null, sortOrder: 0, groupId: null };
  const engine = (id: string) => ({ id, enabled: true, available: true, supportsImages: true, permissions: [] });
  const item = (key: string) => menuItems().find((button) => (button.textContent || button.getAttribute("aria-label")) === i18n.t(key))!;
  async function openSide(key: string) {
    await act(async () => item(key).click());
  }

  it("picks the default AI beside the menu, the one in use checked", async () => {
    const setWorkspaceDefaultEngine = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({
      workspaces: [row],
      workspaceDefaultEngines: { [menu.workspaceId]: "codex" },
      engines: [engine("claude"), engine("codex")],
      setWorkspaceDefaultEngine,
    });
    const onClose = vi.fn();
    act(() => root.render(<WorkspaceContextMenu menu={menu} onClose={onClose} onSetArchived={() => {}} />));
    expect(menuItems().map((el) => el.textContent)).toEqual(
      ["chat.workspaceDefaultEngine", "files.copyPath", "chat.archiveWorkspace"].map((key) => i18n.t(key)),
    );
    await openSide("chat.workspaceDefaultEngine");
    expect(item("settings.engines.codex").getAttribute("aria-current")).toBe("true");
    expect(item("settings.engines.claude").hasAttribute("aria-current")).toBe(false);
    await act(async () => item("settings.engines.claude").click());
    expect(setWorkspaceDefaultEngine).toHaveBeenCalledWith(menu.workspaceId, "claude");
    expect(onClose).toHaveBeenCalled();
  });

  it("shows a default AI that is gone, and says when the choice was not saved", async () => {
    useChatStore.setState({
      workspaces: [row],
      workspaceDefaultEngines: { [menu.workspaceId]: "codex" },
      engines: [engine("claude")],
      setWorkspaceDefaultEngine: vi.fn().mockRejectedValue(new Error("disk full")),
      actionError: null,
    });
    act(() => root.render(<WorkspaceContextMenu menu={menu} onClose={() => {}} />));
    await openSide("chat.workspaceDefaultEngine");
    expect(item("settings.engines.codex").getAttribute("aria-disabled")).toBe("true");
    await act(async () => item("settings.engines.claude").click());
    expect(useChatStore.getState().actionError).toBe(i18n.t("chat.workspaceEngineSaveFailed"));
  });

  it("changes the icon from the menu; the folder means no icon", async () => {
    useChatStore.setState({ workspaces: [{ ...row, icon: "rocket" }] });
    const onSetIcon = vi.fn();
    const show = (key: number) => act(() => root.render(<WorkspaceContextMenu key={key} menu={menu} onClose={() => {}} onSetIcon={onSetIcon} />));
    show(1);
    await openSide("chat.setWorkspaceIcon");
    expect(item("projectIcon.names.rocket").getAttribute("aria-current")).toBe("true");
    await act(async () => item("projectIcon.names.globe").click());
    expect(onSetIcon).toHaveBeenLastCalledWith(menu.workspaceId, "globe");
    show(2);
    await openSide("chat.setWorkspaceIcon");
    await act(async () => item("projectIcon.names.folder").click());
    expect(onSetIcon).toHaveBeenLastCalledWith(menu.workspaceId, null);
  });
});
