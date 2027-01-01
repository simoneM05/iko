// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionMeta, Workspace } from "@thock/ipc";

const ipc = vi.hoisted(() => ({
  getAppSettings: vi.fn(),
  updateAppSettings: vi.fn(),
  listWorkspaces: vi.fn(),
  setWorkspaceGroup: vi.fn(),
  setWorkspaceIcon: vi.fn(),
  setWorkspacePinned: vi.fn(),
  setWorkspaceDefaultEngine: vi.fn(),
  removeWorkspace: vi.fn(),
  addWorkspace: vi.fn(),
  listArchivedSessions: vi.fn(),
  restoreSession: vi.fn(),
  deleteSession: vi.fn(),
  applyToSessions: vi.fn(),
  listGrantedRoots: vi.fn(),
  revokeGrantedRoot: vi.fn(),
}));
const pickDirectories = vi.hoisted(() => vi.fn());
vi.mock("@thock/ipc", async (original) => {
  const real = await original<typeof import("@thock/ipc")>();
  return { ...real, ipc: { ...real.ipc, ...ipc } };
});
vi.mock("@thock/ipc/platform", async (original) => ({ ...(await original<object>()), pickDirectories }));
// The desktop app: the web client cannot pick folders.
vi.mock("@thock/ipc/transport", async (original) => ({ ...(await original<object>()), isWeb: false }));
vi.mock("@thock/ipc/events", async (original) => ({ ...(await original<object>()), listenSessionsChanged: vi.fn(async () => () => {}) }));

import i18n from "@thock/i18n";
import { PROJECT_ICON_NAMES } from "@thock/ui/kit/project-icons";
import { useChatStore } from "@thock/chat/features/chat/store";
import { ArchivedSessionsSection } from "@thock/settings/features/settings/ArchivedSessionsSection";
import { GrantedRootsSection } from "@thock/settings/features/settings/GrantedRootsSection";
import { PROJECT_COLORS, whenText } from "@thock/settings/features/settings/project-look";
import { WorkspacesSection } from "@thock/settings/features/settings/WorkspacesSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

const DAY = 86_400_000;
const project = (id: string, more: Partial<Workspace> = {}): Workspace => ({
  id, path: `/p/${id}`, name: id, lastOpenedAt: null, sortOrder: null, groupId: null, ...more,
});
const chat = (id: string, workspacePath: string, title: string, days = 1, more: Partial<SessionMeta> = {}): SessionMeta => ({
  engine: "codex", sessionId: id, workspacePath, filePath: "", fileSize: 0, fileMtimeMs: 0, title, preview: "", createdAt: null,
  updatedAt: Date.now() - days * DAY, messageCount: 2, pinned: false, customTitle: null, ...more,
});

let box: HTMLDivElement;
let root: Root;
const initial = useChatStore.getState();

beforeEach(async () => {
  await i18n.changeLanguage("it");
  for (const fn of Object.values(ipc)) fn.mockReset().mockResolvedValue(undefined);
  ipc.getAppSettings.mockResolvedValue({ workspaceGroups: [] });
  ipc.listWorkspaces.mockImplementation(async () => useChatStore.getState().workspaces);
  pickDirectories.mockReset();
  window.location.hash = "#/settings";
  useChatStore.setState({
    ...initial,
    workspaces: [project("shop", { groupId: "g1", icon: "shopping-cart" }), project("site", { groupId: "g1" }), project("tree", { kind: "worktree", parentId: "shop" }), project("loose")],
    workspaceGroups: [{ id: "g1", name: "Lavoro", sortOrder: 0 }, { id: "g2", name: "Casa", sortOrder: 1 }],
    sessions: [
      chat("1", "/p/shop", "Vecchia", 9, { pinned: true }), chat("2", "/p/shop/api", "Pagina ordine", 1), chat("3", "/p/tree", "Ramo", 3),
      chat("4", "/p/shop", "", 0, { messageCount: 0 }),
    ],
    engines: [{ id: "codex", available: true, enabled: true }, { id: "kimi", available: false, enabled: true }] as never,
  }, true);
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  useChatStore.setState(initial, true);
  vi.restoreAllMocks();
});

const show = (page: ReactNode) => act(async () => root.render(page));
const one = <T extends HTMLElement = HTMLElement>(selector: string) => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`missing: ${selector}`);
  return found;
};
const button = (text: string, within: ParentNode = document) => {
  const found = [...within.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === text || b.textContent?.startsWith(text));
  if (!found) throw new Error(`no button: ${text}`);
  return found;
};
const click = (element: HTMLElement) => act(async () => element.click());
const press = (element: HTMLElement, key: string) =>
  act(async () => { element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const type = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const place = (id: string) => one(`[data-project-drop="${id}"]`);
const groupOrder = () => [...document.querySelectorAll("[data-group-grip]")].map((grip) => grip.getAttribute("data-group-grip"));
const names = () => useChatStore.getState().workspaceGroups.map((g) => g.name);
const workspace = (id: string) => useChatStore.getState().workspaces.find((w) => w.id === id);
const open = (id: string) => click(one(`[data-tile="${id}"] button`));

const pointer = (target: EventTarget, kind: string, x: number, y: number) => {
  const event = new MouseEvent(kind, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
  target.dispatchEvent(event);
};
/** Presses `from` and moves over `over`; the release is up to the test. */
const drag = (from: HTMLElement, over: HTMLElement) => act(async () => {
  document.elementFromPoint = () => over;
  pointer(from, "pointerdown", 0, 0);
  pointer(window, "pointermove", 40, 40);
});
const drop = () => act(async () => pointer(window, "pointerup", 40, 40));

describe("projects", () => {
  it("has a colour for every project icon", () => {
    expect(Object.keys(PROJECT_COLORS).sort()).toEqual([...PROJECT_ICON_NAMES].sort());
  });

  it("says when in words", () => {
    const say = (days: number) => whenText(i18n.t, "it", Date.now() - days * DAY);
    expect(say(0)).toBe("oggi");
    expect(say(1)).toBe("ieri");
    expect(say(3)).toBe("3 giorni fa");
    expect(say(8)).toBe("una settimana fa");
    expect(say(15)).toBe("2 settimane fa");
    expect(say(800)).toMatch(/^nel \d{4}$/);
  });

  it("counts subfolder and worktree chats, not empty ones, and shows the latest title", async () => {
    await show(<WorkspacesSection />);
    expect(one('[data-tile="shop"]').textContent).toContain("Pagina ordine");
    expect(one('[data-tile="shop"]').textContent).toContain("3 chat, ieri");
    expect(document.querySelector('[data-tile="tree"]')).toBeNull();
    expect(place("").querySelector('[data-tile="loose"]')?.textContent).toContain("Ancora nessuna chat");
  });

  it("renames a group in place, and says what is wrong with a name", async () => {
    await show(<WorkspacesSection />);
    const input = place("g1").querySelector("input")!;
    await type(input, "Casa");
    await press(input, "Enter");
    expect(place("g1").querySelector('[role="alert"]')?.textContent).toContain("già un gruppo");
    await type(input, " ");
    await press(input, "Enter");
    expect(place("g1").querySelector('[role="alert"]')?.textContent).toContain("Dai un nome");
    expect(names()).toEqual(["Lavoro", "Casa"]);
    const outside = vi.fn();
    window.addEventListener("keydown", outside);
    await press(input, "Escape");
    window.removeEventListener("keydown", outside);
    expect(outside).not.toHaveBeenCalled();
    expect(input.value).toBe("Lavoro");
    await type(input, "Ufficio");
    await press(input, "Enter");
    expect(names()).toContain("Ufficio");
    expect(ipc.updateAppSettings).toHaveBeenCalledTimes(1);
  });

  it("makes a new group first in the list; left empty it goes away", async () => {
    await show(<WorkspacesSection />);
    await click(button("Nuovo gruppo"));
    const input = document.activeElement as HTMLInputElement;
    await press(input, "Enter");
    expect(one('[role="alert"]').textContent).toContain("Dai un nome");
    await press(input, "Escape");
    expect(names()).toHaveLength(2);
    expect(document.querySelectorAll("section")).toHaveLength(3);

    await click(button("Nuovo gruppo"));
    await type(document.activeElement as HTMLInputElement, "Clienti");
    await press(document.activeElement as HTMLElement, "Enter");
    expect(place(groupOrder()[0]!).querySelector("input")!.value).toBe("Clienti");
  });

  it("deletes a group only at the second press; its projects stay", async () => {
    await show(<WorkspacesSection />);
    await click(button("Elimina gruppo", place("g1")));
    expect(place("g1").textContent).toContain("I progetti restano");
    expect(names()).toContain("Lavoro");
    await click(button("Confermi?", place("g1")));
    expect(names()).toEqual(["Casa"]);
    expect(place("").querySelector('[data-tile="shop"]')).toBeTruthy();
  });

  it("disarms the second press when it is left", async () => {
    await show(<WorkspacesSection />);
    const remove = button("Elimina gruppo", place("g1"));
    await click(remove);
    await act(async () => remove.blur());
    await click(remove);
    expect(names()).toContain("Lavoro");
  });

  it("moves a project by dragging it, without opening it", async () => {
    await show(<WorkspacesSection />);
    await drag(one('[data-tile="shop"]'), place("g2"));
    expect(place("g2").getAttribute("data-drop-hover")).toBe("true");
    await drop();
    expect(ipc.setWorkspaceGroup).toHaveBeenCalledWith("shop", "g2");
    expect(place("g2").querySelector('[data-tile="shop"]')).toBeTruthy();
    expect(place("g2").hasAttribute("data-drop-hover")).toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("Esc, or leaving the page, puts a dragged project back", async () => {
    await show(<WorkspacesSection />);
    const tile = one('[data-tile="shop"]');
    await drag(tile, place("g2"));
    await press(document.body, "Escape");
    await drop();
    expect(tile.style.translate).toBe("");
    await drag(tile, place("g2"));
    await show(null);
    await drop();
    expect(ipc.setWorkspaceGroup).not.toHaveBeenCalled();
  });

  it("puts a project back and says why when its group cannot be saved", async () => {
    ipc.setWorkspaceGroup.mockRejectedValueOnce(new Error("disco pieno"));
    const saved = useChatStore.getState().workspaces;
    ipc.listWorkspaces.mockResolvedValue(saved);
    await show(<WorkspacesSection />);
    await drag(one('[data-tile="shop"]'), place("g2"));
    await drop();
    expect(place("g1").querySelector('[data-tile="shop"]')).toBeTruthy();
    expect(place("g1").querySelector('[role="alert"]')?.textContent).toContain("disco pieno");
  });

  it("moves a group with the arrows, keeping the focus, and by dragging its handle", async () => {
    await show(<WorkspacesSection />);
    const grip = one('[data-group-grip="g2"]');
    grip.focus();
    await press(grip, "ArrowUp");
    expect(groupOrder()).toEqual(["g2", "g1"]);
    expect(document.activeElement?.getAttribute("data-group-grip")).toBe("g2");
    expect(one('[role="status"]').textContent).toBe("Casa: posto 1 di 2");
    await press(grip, "ArrowUp");
    expect(groupOrder()).toEqual(["g2", "g1"]);
    await drag(one('[data-group-grip="g1"]'), place("g2"));
    await drop();
    expect(groupOrder()).toEqual(["g1", "g2"]);
  });

  it("the card names, colours, moves and pins the project", async () => {
    await show(<WorkspacesSection />);
    await open("shop");
    const card = one('[role="dialog"]');
    expect(card.textContent).toContain("/p/shop");
    await click(button("Razzo", card));
    expect(ipc.setWorkspaceIcon).toHaveBeenCalledWith("shop", "rocket");
    await click(button("Casa", card.querySelectorAll("section")[2]));
    expect(workspace("shop")?.groupId).toBe("g2");
    await click(button("Fissa in alto", card));
    expect(workspace("shop")?.pinned).toBe(true);
    const input = card.querySelector("input")!;
    await type(input, "Bottega");
    await click(button("Chiudi", card));
    expect(useChatStore.getState().workspaceAliases.shop).toBe("Bottega");
    expect(one('[data-tile="shop"]').textContent).toContain("Bottega");
    await open("shop");
    const again = one<HTMLInputElement>('[role="dialog"] input');
    await type(again, "");
    await press(again, "Enter");
    expect(useChatStore.getState().workspaceAliases.shop).toBeUndefined();
  });

  it("offers only engines that can be used, and says when the choice is not saved", async () => {
    useChatStore.setState({ workspaceDefaultEngines: { shop: "kimi" } });
    ipc.setWorkspaceDefaultEngine.mockRejectedValueOnce(new Error("no")).mockResolvedValueOnce({ shop: "codex" });
    await show(<WorkspacesSection />);
    await open("shop");
    const card = one('[role="dialog"]');
    expect(button("Kimi", card).disabled).toBe(true);
    await click(button("Codex", card));
    expect(card.querySelector('[role="alert"]')?.textContent).toBe("no");
    await click(button("Codex", card));
    expect(card.querySelector('[role="alert"]')).toBeNull();
    expect(useChatStore.getState().workspaceDefaultEngines.shop).toBe("codex");
  });

  it("removes a project and its worktrees at the second press, naming them first", async () => {
    ipc.removeWorkspace.mockImplementation(async (id: string) => {
      useChatStore.setState((s) => ({ workspaces: s.workspaces.filter((w) => w.id !== id) }));
    });
    await show(<WorkspacesSection />);
    await open("shop");
    await click(button("Togli da Kitsubi"));
    expect(one('[role="dialog"]').textContent).toContain("Toglie anche il suo worktree tree");
    expect(ipc.removeWorkspace).not.toHaveBeenCalled();
    await click(button("Confermi?"));
    expect(ipc.removeWorkspace.mock.calls).toEqual([["tree"], ["shop"]]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("stops at the first removal that fails and says it in the card, not in the chat", async () => {
    ipc.removeWorkspace.mockRejectedValue(new Error("occupato"));
    await show(<WorkspacesSection />);
    await open("shop");
    await click(button("Togli da Kitsubi"));
    await click(button("Confermi?"));
    expect(ipc.removeWorkspace).toHaveBeenCalledTimes(1);
    expect(one('[role="dialog"] [role="alert"]').textContent).toBe("occupato");
    expect(useChatStore.getState().actionError).toBeNull();
  });

  it("opens the last chat of a project, or a new one", async () => {
    const selectSession = vi.fn(async () => {});
    const startNewChat = vi.fn();
    useChatStore.setState({ selectSession, startNewChat } as never);
    await show(<WorkspacesSection />);
    await open("shop");
    await click(button("Apri"));
    expect(selectSession).toHaveBeenCalledWith("codex", "2", "/p/shop/api");
    expect(window.location.hash).toBe("#/");
    await open("loose");
    await click(button("Apri"));
    expect(startNewChat).toHaveBeenCalledWith("/p/loose", undefined, expect.any(Function));
  });

  it("brings back a project put aside instead of opening it", async () => {
    useChatStore.setState({ archivedWorkspaces: ["loose"] });
    await show(<WorkspacesSection />);
    expect(one('[data-tile="loose"]').textContent).toContain("Messo da parte");
    await open("loose");
    await click(button("Riporta"));
    expect(useChatStore.getState().archivedWorkspaces).toEqual([]);
  });

  it("adds folders with the usual picker; a cancelled one does nothing, a failed one says so", async () => {
    await show(<WorkspacesSection />);
    pickDirectories.mockResolvedValueOnce([]);
    await click(button("Aggiungi una cartella"));
    expect(ipc.addWorkspace).not.toHaveBeenCalled();
    pickDirectories.mockResolvedValueOnce(["/a", "/b"]);
    ipc.addWorkspace.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("non c’è"));
    await click(button("Aggiungi una cartella"));
    expect(ipc.addWorkspace).toHaveBeenCalledTimes(2);
    expect(place("").querySelector('[role="alert"]')?.textContent).toBe("non c’è");
  });
});

describe("archive", () => {
  const cards = () => [...document.querySelectorAll("ul > li")];

  it("filters by project and brings a chat back", async () => {
    let list = [chat("a", "/p/shop/api", "Carrello", 34), chat("b", "/p/tree", "Ramo", 1), chat("c", "/gone/x", "Idee")];
    ipc.listArchivedSessions.mockImplementation(async () => list);
    ipc.restoreSession.mockImplementation(async (_engine: string, id: string) => { list = list.filter((s) => s.sessionId !== id); });
    await show(<ArchivedSessionsSection />);
    expect(box.textContent).toContain("3 chat messe da parte.");
    expect(cards()[0].textContent).toContain("Ferma da 34 giorni");
    // The worktree's chat belongs to its project: two origins, not three.
    expect([...document.querySelectorAll('[role="radio"]')].map((r) => r.textContent)).toEqual(["Tutte", "shop", "x"]);
    await click(one('[role="radio"][title="x"]'));
    expect(cards()).toHaveLength(1);
    await click(button("Riporta “Idee”"));
    expect(ipc.restoreSession).toHaveBeenCalledWith("codex", "c");
    expect(one('[role="status"]').textContent).toContain("/gone/x");
    // Nothing left of that folder: all the others again.
    expect(cards()).toHaveLength(2);
  });

  it("deletes for good only at the second press, with the warning", async () => {
    ipc.listArchivedSessions.mockResolvedValueOnce([chat("a", "/p/shop", "Carrello")]).mockResolvedValue([]);
    await show(<ArchivedSessionsSection />);
    await click(button("Elimina “Carrello”"));
    expect(ipc.deleteSession).not.toHaveBeenCalled();
    expect([...cards()[0].querySelectorAll('[aria-hidden="false"]')].map((e) => e.textContent)).toContain("Si cancella anche il suo file.");
    await click(button("Per sempre?"));
    expect(ipc.deleteSession).toHaveBeenCalledWith("codex", "a");
    expect(box.textContent).toContain("Archivio vuoto.");
  });

  it("says a failure on the chat's own card and keeps it", async () => {
    ipc.listArchivedSessions.mockResolvedValue([chat("a", "/p/shop", "Carrello"), chat("b", "/p/shop", "Menu")]);
    ipc.restoreSession.mockRejectedValue(new Error("bloccato"));
    await show(<ArchivedSessionsSection />);
    await click(button("Riporta “Menu”"));
    expect(cards()).toHaveLength(2);
    expect(cards()[1].querySelector('[role="alert"]')?.textContent).toBe("bloccato");
    expect(cards()[0].querySelector('[role="alert"]')).toBeNull();
  });

  it("an archive that cannot be read is not called empty, and can be read again", async () => {
    ipc.listArchivedSessions.mockRejectedValueOnce(new Error("db")).mockResolvedValue([]);
    await show(<ArchivedSessionsSection />);
    expect(one('[role="alert"]').textContent).toContain("db");
    expect(box.textContent).not.toContain("Archivio vuoto");
    await click(button("Riprova"));
    expect(box.textContent).toContain("Archivio vuoto");
  });

  it("deletes many at once: all those of the filter, unseen ones too, and nothing else", async () => {
    let list = [...Array.from({ length: 70 }, (_, i) => chat(`${i}`, "/p/shop", `Chat ${i}`)), chat("other", "/gone/x", "Idee")];
    ipc.listArchivedSessions.mockImplementation(async () => list);
    ipc.applyToSessions.mockImplementation(async (_action: string, sessions: SessionMeta[]) => {
      const failed = (id: string) => (id === "3" ? { error: "bloccato" } : {});
      list = list.filter((s) => s.sessionId === "3" || !sessions.some((x) => x.sessionId === s.sessionId));
      return sessions.map(({ engine, sessionId }) => ({ engine, sessionId, ...failed(sessionId) }));
    });
    await show(<ArchivedSessionsSection />);
    await click(button("Seleziona conversazioni"));
    await click(one('[role="radio"][title="shop"]'));
    await click(button("Seleziona tutte e 70"));
    const bar = () => one('[aria-label="Conversazioni scelte"]');
    expect(bar().textContent).toContain("70 selezionate");
    // One more is archived meanwhile: nobody chose it.
    list = [...list, chat("late", "/p/shop", "Tardi")];
    await click(button("Elimina", bar()));
    expect(ipc.applyToSessions).not.toHaveBeenCalled();
    await click(button("Elimina 70"));
    const calls = ipc.applyToSessions.mock.calls as [string, SessionMeta[], boolean][];
    expect(calls.flatMap(([, sessions]) => sessions.map((s) => s.sessionId))).toEqual(Array.from({ length: 70 }, (_, i) => `${i}`));
    expect(calls.filter(([, , last]) => last)).toHaveLength(1);
    expect(bar().textContent).toContain("Chat 3: bloccato");
    expect(cards()[0].textContent).toContain("Ferma da");
    expect(document.querySelectorAll("li [role=checkbox]")).toHaveLength(1);
  });

  it("brings many back, and leaving the page ends the choice", async () => {
    ipc.listArchivedSessions.mockResolvedValue([chat("a", "/p/shop", "Carrello"), chat("b", "/p/shop", "Menu"), chat("c", "/p/shop", "Prezzi")]);
    ipc.applyToSessions.mockImplementation(async (_action: string, sessions: SessionMeta[]) => sessions.map(({ engine, sessionId }) => ({ engine, sessionId })));
    await show(<ArchivedSessionsSection />);
    await click(button("Seleziona conversazioni"));
    await click(cards()[1].querySelector<HTMLElement>('[role="checkbox"]')!);
    await click(button("Ripristina"));
    expect(ipc.applyToSessions.mock.calls[0]).toEqual(["restore", [expect.objectContaining({ sessionId: "b" })], false]);
    await click(button("Seleziona conversazioni"));
    // Esc ends the choice, and Settings, which closes on Esc, does not see it.
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => void document.body.dispatchEvent(esc));
    expect([esc.defaultPrevented, document.querySelector('[role="checkbox"]')]).toEqual([true, null]);
    await click(button("Seleziona conversazioni"));
    await show(null);
    await show(<ArchivedSessionsSection />);
    expect(document.querySelector('[role="checkbox"]')).toBeNull();
  });

  it("draws hundreds of chats a part at a time", async () => {
    ipc.listArchivedSessions.mockResolvedValue(Array.from({ length: 150 }, (_, i) => chat(`${i}`, "/p/shop", `Chat ${i}`)));
    await show(<ArchivedSessionsSection />);
    expect(cards()).toHaveLength(60);
    await click(button("Mostra altre 60"));
    await click(button("Mostra altre 30"));
    expect(cards()).toHaveLength(150);
  });
});

describe("allowed folders", () => {
  it("takes the permission back at the second press; a failure keeps the folder", async () => {
    ipc.listGrantedRoots.mockResolvedValue(["/home/ada/Documenti", "/dati/listini"]);
    ipc.revokeGrantedRoot.mockRejectedValueOnce(new Error("no"));
    await show(<GrantedRootsSection />);
    const revoke = async () => {
      await click(button("Togli il permesso a /dati/listini"));
      await click(button("Confermi?"));
    };
    await click(button("Togli il permesso a /dati/listini"));
    expect(ipc.revokeGrantedRoot).not.toHaveBeenCalled();
    await click(button("Confermi?"));
    expect(ipc.revokeGrantedRoot).toHaveBeenCalledWith("/dati/listini");
    expect(document.querySelectorAll("li")).toHaveLength(2);
    expect(one('[role="alert"]').textContent).toBe("no");
    await revoke();
    expect(document.querySelectorAll("li")).toHaveLength(1);
    expect(box.textContent).toContain("solo in questa cartella.");
  });
});
