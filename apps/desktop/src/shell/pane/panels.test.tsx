// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { panelTabRegistry } from "@thock/ipc/registry";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";

const log = vi.hoisted(() => [] as string[]);
vi.mock("@thock/terminal/features/terminal/TerminalView", () => ({
  TerminalView: ({ cwd }: { cwd: string }) => {
    useEffect(() => {
      log.push(`shell ${cwd}`);
      return () => void log.push(`shell gone ${cwd}`);
    }, [cwd]);
    return null;
  },
}));
import { PaneSwitches, SidePanel } from "./SidePanel";
import { ensureShell, TerminalPanel } from "./TerminalPanel";
import { clampSize, SIZES, usePanels, type Panels } from "./use-panels";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
let panels: Panels;
function Shell({ path }: { path: string }) {
  panels = usePanels();
  return (
    <>
      <TerminalPanel panels={panels} workspacePath={path} />
      <PaneSwitches isShown={panels.isShown} onToggle={panels.toggle} changeCount={2} />
      <SidePanel panels={panels} workspacePath={path} leftWidth={264} />
    </>
  );
}
const render = (path = "/a") => act(async () => root.render(<Shell path={path} />));
const run = (fn: () => void) => act(async () => fn());
const button = (label: string) => host.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!;
const openTerminal = (path = "/a") =>
  run(() => {
    ensureShell(path);
    panels.show("terminal");
  });
/** A new launch: same storage, new page. */
const relaunch = async () => {
  act(() => root.unmount());
  log.length = 0;
  root = createRoot(host);
  await render();
};

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  log.length = 0;
  useTerminalStore.setState({ tabsByWorkspace: {}, activeByWorkspace: {} });
  for (const id of ["files", "changes"]) {
    panelTabRegistry.register({
      id,
      label: () => id,
      component: ({ visible }) => {
        useEffect(() => void log.push(`mount ${id}`), []);
        return <p>{`${id} ${visible ? "on" : "off"}`}</p>;
      },
    });
  }
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("starts closed at every launch, with nothing mounted and no shell", async () => {
  await render();
  await openTerminal();
  await run(() => panels.show("files"));
  await run(() => panels.resize("width", 500));
  log.length = 0;
  await relaunch();
  expect([panels.side, panels.terminal]).toEqual([null, false]);
  expect(button("Files")).not.toBeNull();
  expect(log).toEqual([]);
  expect(panels.width).toBe(500);
});

it("an icon shows its panel in place of the other; one opened before stays mounted", async () => {
  await render();
  await act(async () => button("Changes (2)").click());
  expect(host.textContent).toContain("changes on");
  await act(async () => button("Files").click());
  expect(host.textContent).toContain("changes off");
  expect(host.textContent).toContain("files on");
  await act(async () => button("Files").click());
  expect(panels.side).toBeNull();
  expect(host.textContent).toContain("files off");
  await act(async () => button("Changes (2)").click());
  await act(async () => button("Close Changes").click());
  expect(panels.side).toBeNull();
  expect(log).toEqual(["mount changes", "mount files"]);
});

it("the terminal and the side panel do not close each other", async () => {
  await render();
  await openTerminal();
  await run(() => panels.toggle("files"));
  expect([panels.isShown("terminal"), panels.isShown("files"), panels.isShown("changes")]).toEqual([true, true, false]);
  await run(() => panels.toggle("terminal"));
  expect([panels.isShown("terminal"), panels.isShown("files")]).toEqual([false, true]);
});

it("keeps the shell while hidden, and changing project starts none", async () => {
  await render();
  await openTerminal();
  expect(log).toEqual(["shell /a"]);
  await run(() => panels.hide("terminal"));
  await run(() => panels.show("terminal"));
  expect(log).toEqual(["shell /a"]);
  await render("/b");
  expect(useTerminalStore.getState().tabsByWorkspace["/b"]).toBeUndefined();
  expect(log).not.toContain("shell /b");
  await run(() => ensureShell("/b"));
  expect(log).toContain("shell /b");
});

it("closing the last shell closes the terminal instead of starting another", async () => {
  await render();
  await openTerminal();
  await act(async () => button("Close terminal").click());
  expect(useTerminalStore.getState().tabsByWorkspace["/a"]).toEqual([]);
  expect(panels.terminal).toBe(false);
});

it("sizes stay within their limits whatever was saved", async () => {
  localStorage.setItem("thock.shell.panels", JSON.stringify({ width: 99999, height: "tall" }));
  await render();
  expect([panels.width, panels.height]).toEqual([SIZES.width[1], SIZES.height[2]]);
  expect(clampSize("height", 1)).toBe(SIZES.height[0]);
  localStorage.setItem("thock.shell.panels", "{broken");
  await relaunch();
  expect([panels.width, panels.height]).toEqual([SIZES.width[2], SIZES.height[2]]);
});
