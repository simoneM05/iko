// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@thock/ipc/transport", async (original) => ({ ...(await original<object>()), invoke, isWeb: false }));
import { readUiPrefs, resetUiPrefsCache, setUiPref } from "@thock/ui/kit/ui-prefs";
import { startTray } from "@thock/workbench/features/tray/tray";
import { TasksWindow } from "./TasksWindow";
import { TrayOffer } from "./TrayOffer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let available: boolean;
let refuse: boolean;
const calls = (name: string) => invoke.mock.calls.filter(([command]) => command === name);
const render = (ui: ReactNode) => act(async () => root.render(ui));
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name)!;
const click = (name: string) => act(async () => button(name).click());

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  resetUiPrefsCache();
  available = true;
  refuse = false;
  invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "tray_available") return available;
    if (command === "tray_show" && refuse) throw "no library";
    return command === "tasks_list" ? [] : undefined;
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("the offer of the icon", () => {
  it("adds it, says where it is and does not come back", async () => {
    await render(<TrayOffer />);
    await click("Add to the bar");
    expect(calls("tray_show")).toEqual([["tray_show", { labels: { tasks: "Tasks", app: "Open Kitsubi" } }]]);
    expect(readUiPrefs().trayIcon).toBe("on");
    expect(host.textContent).toBe("Done: look for Kitsubi in your computer's bar.");
    await render(null);
    await render(<TrayOffer />);
    expect(host.textContent).toBe("");
  });

  it("takes no for an answer", async () => {
    await render(<TrayOffer />);
    await click("Not now");
    expect([readUiPrefs().trayIcon, host.textContent, calls("tray_show")]).toEqual(["off", "", []]);
  });

  it("stays, with the reason, when the system refuses", async () => {
    refuse = true;
    await render(<TrayOffer />);
    await click("Add to the bar");
    expect(host.querySelector('[role="alert"]')!.textContent).toBe("no library");
    expect(readUiPrefs().trayIcon).toBe("ask");
  });

  it("is not made where the desktop has no place for it", async () => {
    available = false;
    await render(<TrayOffer />);
    expect(host.textContent).toBe("");
  });
});

describe("the icon at launch", () => {
  it("comes back only if it was added, and follows the choice and the language", async () => {
    const stop = startTray();
    expect(invoke).not.toHaveBeenCalled();
    setUiPref("trayIcon", "on");
    await i18n.changeLanguage("it");
    expect(calls("tray_show").map(([, args]) => args.labels.app)).toEqual(["Open Kitsubi", "Apri Kitsubi"]);
    setUiPref("clock", "24");
    expect(calls("tray_show")).toHaveLength(2);
    setUiPref("trayIcon", "off");
    expect(calls("tray_hide")).toHaveLength(1);
    stop();
    setUiPref("trayIcon", "on");
    expect(calls("tray_show")).toHaveLength(2);
  });
});

describe("the window of the icon", () => {
  const hidden = () => calls("tasks_window_hide").length;
  const blur = () => act(async () => void window.dispatchEvent(new Event("blur")));

  it("goes away with Esc, a press beside the panel or in another program", async () => {
    await render(<TasksWindow />);
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(hidden()).toBe(1);
    await act(async () => void host.querySelector("section")!.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(hidden()).toBe(1);
    await act(async () => void host.firstElementChild!.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(hidden()).toBe(2);
    await blur();
    expect(hidden()).toBe(3);
  });

  it("stays while the calendar of the day field has the focus", async () => {
    await render(<TasksWindow />);
    host.querySelector("[inert]")!.removeAttribute("inert");
    host.querySelector<HTMLInputElement>('input[type="date"]')!.focus();
    await blur();
    expect(hidden()).toBe(0);
  });

  it("opens the app and leaves", async () => {
    await render(<TasksWindow />);
    await click("Open Kitsubi");
    expect([hidden(), calls("main_window_show").length]).toEqual([1, 1]);
  });
});
