import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings } from "@thock/ipc";

const mocks = vi.hoisted(() => ({
  getAppSettings: vi.fn(),
  updateAppSettings: vi.fn(),
  setAppControl: vi.fn(),
  setAppReadPages: vi.fn(),
  setAppUsePages: vi.fn(),
  autostartGet: vi.fn(),
  autostartSet: vi.fn(),
  terminalShells: vi.fn(),
  playNoticeSound: vi.fn(),
  sendTestNotification: vi.fn(),
}));
vi.mock("@thock/ipc", () => ({
  ipc: new Proxy(
    {
      getAppSettings: mocks.getAppSettings,
      updateAppSettings: mocks.updateAppSettings,
      setAppControl: mocks.setAppControl,
      setAppReadPages: mocks.setAppReadPages,
      setAppUsePages: mocks.setAppUsePages,
      autostartGet: mocks.autostartGet,
      autostartSet: mocks.autostartSet,
      terminalShells: mocks.terminalShells,
    },
    { get: (target, prop) => (prop in target ? Reflect.get(target, prop) : async () => null) },
  ),
}));
vi.mock("@thock/ipc/platform", async (original) => ({ ...(await original<object>()), IS_LINUX: true, isWeb: false }));
vi.mock("@thock/ipc/transport", async (original) => ({
  ...(await original<typeof import("@thock/ipc/transport")>()),
  isWeb: false,
}));
vi.mock("@thock/chat/features/chat/notice-sound", () => ({ playNoticeSound: mocks.playNoticeSound }));
vi.mock("@thock/chat/features/chat/notifications", async (original) => ({
  ...(await original<typeof import("@thock/chat/features/chat/notifications")>()),
  sendTestNotification: mocks.sendTestNotification,
}));

import i18n from "@thock/i18n";
import { recordPrompt } from "@thock/chat/features/chat/prompt-history";
import { useChatStore } from "@thock/chat/features/chat/store";
import { AgentsWorkSection } from "@thock/settings/features/settings/AgentsWorkSection";
import { useReaders } from "@thock/workbench/features/site/readers";
import { ChatWritingSection } from "@thock/settings/features/settings/ChatWritingSection";
import { GeneralAppSection } from "@thock/settings/features/settings/GeneralAppSection";
import { NotificationsSection } from "@thock/settings/features/settings/NotificationsSection";
import { readUiPrefs, resetUiPrefsCache } from "@thock/ui/kit/ui-prefs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let stored: AppSettings;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  resetUiPrefsCache();
  vi.clearAllMocks();
  stored = {
    theme: "light", titlebar: "native", language: "system", sidebarThreadLimit: 5, composerSendShortcut: "enter",
    terminalShellPath: null, customModels: {},
  } as unknown as AppSettings;
  // A field left out of a save comes back with the backend's default.
  mocks.getAppSettings.mockImplementation(async () => ({ ...({ sidebarThreadLimit: 5, theme: "system" } as Partial<AppSettings>), ...stored }));
  mocks.updateAppSettings.mockImplementation(async (next: AppSettings) => {
    stored = next;
  });
  mocks.autostartGet.mockResolvedValue(false);
  mocks.autostartSet.mockResolvedValue(undefined);
  mocks.terminalShells.mockResolvedValue([{ name: "zsh", path: "/bin/zsh" }]);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  resetUiPrefsCache();
});

const render = (ui: ReactNode) => act(async () => root.render(ui));
const row = (anchor: string) => container.querySelector<HTMLElement>(`[data-setting-anchor="${anchor}"]`);
const click = (el: Element | null | undefined) => {
  if (!el) throw new Error("nothing to click");
  return act(async () => (el as HTMLElement).click());
};
// A tile is itself the switch; a row holds one.
const toggle = (anchor: string) => {
  const el = row(anchor)!;
  return el.matches('[role="switch"]') ? el : el.querySelector<HTMLElement>('[role="switch"]')!;
};
const radio = (anchor: string, name: string) =>
  [...row(anchor)!.querySelectorAll<HTMLElement>('[role="radio"]')].find((el) =>
    (el.getAttribute("aria-label") ?? el.textContent ?? "").includes(name),
  );
const button = (label: string, scope: ParentNode = container) =>
  [...scope.querySelectorAll("button")].find((el) => el.textContent?.trim() === label);

async function pick(anchor: string, label: string) {
  const trigger = row(anchor)!.querySelector("button")!;
  const press = (el: Element) =>
    act(async () => {
      for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) {
        el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
      }
    });
  await press(trigger);
  const option = [...document.body.querySelectorAll('[role="option"]')].find((el) => el.textContent?.trim() === label);
  if (!option) throw new Error(`option not rendered: ${label}`);
  await press(option);
}

describe("General › App", () => {
  it("shows opening at login only where the system can do it", async () => {
    mocks.autostartGet.mockResolvedValue(null);
    await render(<GeneralAppSection />);
    expect(row("language")).not.toBeNull();
    expect(row("autostart")).toBeNull();
  });

  it("puts the switch back and says why when the system refuses", async () => {
    mocks.autostartSet.mockRejectedValue(new Error("read-only home"));
    await render(<GeneralAppSection />);
    await click(toggle("autostart"));
    expect(mocks.autostartSet).toHaveBeenCalledWith(true);
    expect(toggle("autostart").getAttribute("aria-checked")).toBe("false");
    expect(row("autostart")!.textContent).toContain("read-only home");
  });

  it("keeps a shell and a number of chats it does not know on their lists", async () => {
    stored = { ...stored, terminalShellPath: "/opt/nu", sidebarThreadLimit: 7 };
    await render(<GeneralAppSection />);
    expect(row("terminalShell")!.textContent).toContain("/opt/nu");
    expect(row("sidebarThreadLimit")!.textContent).toContain("7");
    await pick("terminalShell", i18n.t("prefs.app.terminalSystem"));
    expect(stored.terminalShellPath).toBeNull();
  });

  it("chooses how many chats, how old, and the order of the projects", async () => {
    await render(<GeneralAppSection />);
    await pick("sidebarThreadLimit", "30");
    expect(stored.sidebarThreadLimit).toBe(30);
    await pick("sidebarChatDays", i18n.t("prefs.app.chatDaysLast", { count: 30 }));
    expect(readUiPrefs().sidebarChatDays).toBe(30);
    expect(readUiPrefs().projectOrder).toBe("recent");
    await click([...row("projectOrder")!.querySelectorAll<HTMLElement>("button, [role=radio]")].find((el) => el.textContent === i18n.t("prefs.app.projectOrderManual"))!);
    expect(readUiPrefs().projectOrder).toBe("manual");
  });

  it("asks twice before putting everything back", async () => {
    stored = { ...stored, sidebarThreadLimit: 20 };
    await render(<GeneralAppSection />);
    await click(button(i18n.t("prefs.app.resetDo")));
    expect(mocks.updateAppSettings).not.toHaveBeenCalled();
    await click(button(i18n.t("prefs.app.resetSure")));
    await vi.waitFor(() => expect(mocks.updateAppSettings).toHaveBeenCalled());
    expect("sidebarThreadLimit" in mocks.updateAppSettings.mock.calls[0]![0]).toBe(false);
  });
});

describe("General › Chat and writing", () => {
  it("chooses how a message is sent by picking its keys", async () => {
    await render(<ChatWritingSection />);
    const cards = row("sendShortcut")!.querySelectorAll('[role="radio"]');
    expect(cards[0]!.getAttribute("aria-checked")).toBe("true");
    await click(cards[1]);
    expect(stored.composerSendShortcut).toBe("cmdEnter");
    expect(useChatStore.getState().sendShortcut).toBe("cmdEnter");
  });

  it("finds, deletes and clears the past messages in place", async () => {
    for (const text of ["fix the login page", "write the tests"]) recordPrompt(text);
    await render(<ChatWritingSection />);
    const items = () => [...container.querySelectorAll("li")].map((el) => el.textContent);
    expect(items()).toEqual([]);
    const opener = row("promptHistoryManage")!.querySelector("button")!;
    expect(opener.getAttribute("aria-expanded")).toBe("false");
    await click(opener);
    expect(opener.getAttribute("aria-expanded")).toBe("true");
    expect(items()).toHaveLength(2);

    const input = container.querySelector<HTMLInputElement>(`input[aria-label="${i18n.t("prefs.chat.find")}"]`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "LOGIN");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(items()).toEqual(["fix the login page"]);
    await click(container.querySelector("li button"));
    expect(items()).toEqual([]);
    expect(container.textContent).toContain(i18n.t("prefs.chat.noneFound"));

    await click(button(i18n.t("prefs.chat.clearDo")));
    await click(button(i18n.t("prefs.chat.clearSure")));
    expect(container.textContent).toContain(i18n.t("prefs.chat.none"));
  });
});

describe("General › Agents at work", () => {
  it("changes how much the agents may do, every way explained on its card", async () => {
    useChatStore.setState({ permission: "auto" });
    await render(<AgentsWorkSection />);
    const cards = [...row("permission")!.querySelectorAll('[role="radio"]')];
    expect(cards).toHaveLength(6);
    for (const mode of ["plan", "manual", "acceptEdits", "auto", "dontAsk", "bypass"]) {
      expect(row("permission")!.textContent).toContain(i18n.t(`pages.simple.work.mode.${mode}.desc`));
    }
    const card = (mode: string) => radio("permission", i18n.t(`pages.simple.work.mode.${mode}.name`))!;
    expect(card("auto").getAttribute("aria-checked")).toBe("true");
    await click(card("manual"));
    expect(useChatStore.getState().permission).toBe("manual");
    expect(card("manual").getAttribute("aria-checked")).toBe("true");
    expect(card("auto").getAttribute("aria-checked")).toBe("false");
  });

  it("stores the number of agents as a number", async () => {
    await render(<AgentsWorkSection />);
    await pick("maxRunning", i18n.t("prefs.work.noLimit"));
    expect(readUiPrefs().maxRunning).toBe(0);
  });
});

describe("General › Notifications", () => {
  it("keeps every choice in its place, but still, when they are off", async () => {
    stored = { ...stored, notificationsEnabled: false };
    await render(<NotificationsSection />);
    const switches = [...container.querySelectorAll<HTMLButtonElement>('[role="switch"]')];
    expect(switches.length).toBeGreaterThan(4);
    expect(switches.filter((el) => !el.disabled)).toEqual([toggle("notifications")]);
    await click(toggle("notifyOnCompletion"));
    expect(mocks.updateAppSettings).not.toHaveBeenCalled();
    await click(toggle("notifications"));
    expect(stored.notificationsEnabled).toBe(true);
    expect((toggle("notifyOnCompletion") as HTMLButtonElement).disabled).toBe(false);
  });

  it("writes errors and interruptions with one switch", async () => {
    await render(<NotificationsSection />);
    await click(toggle("notifyOnError"));
    expect(stored).toMatchObject({ notifyOnError: false, notifyOnInterrupted: false });
  });

  it("lets a sound be heard when it is chosen, and none is one of the choices", async () => {
    await render(<NotificationsSection />);
    await pick("notificationSoundEnabled", i18n.t("prefs.notify.sounds.bell"));
    expect(stored.notificationSoundEnabled).toBe(true);
    expect(readUiPrefs().notifySound).toBe("bell");
    expect(mocks.playNoticeSound).toHaveBeenLastCalledWith("bell");
    await pick("notificationSoundEnabled", i18n.t("pages.simple.notify.noSound"));
    expect(stored.notificationSoundEnabled).toBe(false);
    expect(mocks.playNoticeSound).toHaveBeenCalledTimes(1);
  });

  it("says when the system did not take the test notice", async () => {
    mocks.sendTestNotification.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await render(<NotificationsSection />);
    await click(button(i18n.t("prefs.notify.testDo")));
    expect(row("notifyTest")!.textContent).toContain(i18n.t("prefs.notify.testFailed"));
    await click(button(i18n.t("prefs.notify.testDo")));
    expect(row("notifyTest")!.textContent).not.toContain(i18n.t("prefs.notify.testFailed"));
  });
});

describe("agents opening things in Iko", () => {
  it("is off until chosen, and goes back when the choice cannot be saved", async () => {
    await render(<AgentsWorkSection />);
    expect(toggle("appControl").getAttribute("aria-checked")).toBe("false");
    await click(toggle("appControl"));
    expect(mocks.setAppControl).toHaveBeenLastCalledWith(true);
    expect(toggle("appControl").getAttribute("aria-checked")).toBe("true");
    mocks.setAppControl.mockRejectedValueOnce("disk full");
    await click(toggle("appControl"));
    expect(toggle("appControl").getAttribute("aria-checked")).toBe("true");
    expect(row("appControl")!.textContent).toContain("disk full");
  });

  it("lets them read pages only with the first one on, and by a choice of its own", async () => {
    await render(<AgentsWorkSection />);
    expect(toggle("appReadPages").hasAttribute("disabled")).toBe(true);
    await click(toggle("appControl"));
    expect(toggle("appReadPages").hasAttribute("disabled")).toBe(false);
    expect(toggle("appReadPages").getAttribute("aria-checked")).toBe("false");
    await click(toggle("appReadPages"));
    expect(mocks.setAppReadPages).toHaveBeenLastCalledWith(true);
    expect(toggle("appReadPages").getAttribute("aria-checked")).toBe("true");
  });

  it("lets them use pages only where they read them, and by a choice of its own", async () => {
    await render(<AgentsWorkSection />);
    await click(toggle("appControl"));
    expect(toggle("appUsePages").hasAttribute("disabled")).toBe(true);
    await click(toggle("appReadPages"));
    expect(toggle("appUsePages").getAttribute("aria-checked")).toBe("false");
    await click(toggle("appUsePages"));
    expect(mocks.setAppUsePages).toHaveBeenLastCalledWith(true);
    expect(toggle("appUsePages").getAttribute("aria-checked")).toBe("true");
    useReaders.getState().answerUse("/ws", "https://example.com", true);
    await click(toggle("appUsePages"));
    expect(useReaders.getState().uses).toEqual({});
    expect(useReaders.getState().byProject).not.toEqual({});
    await click(toggle("appReadPages"));
    expect(toggle("appUsePages").hasAttribute("disabled")).toBe(true);
  });

  it("forgets the sites the user answered for when they are turned off", async () => {
    await render(<AgentsWorkSection />);
    await click(toggle("appControl"));
    await click(toggle("appReadPages"));
    useReaders.getState().answer("/ws", "https://example.com", true);
    mocks.setAppReadPages.mockRejectedValueOnce("disk full");
    await click(toggle("appReadPages"));
    expect(useReaders.getState().byProject).not.toEqual({});
    await click(toggle("appReadPages"));
    expect(useReaders.getState().byProject).toEqual({});
  });
});
