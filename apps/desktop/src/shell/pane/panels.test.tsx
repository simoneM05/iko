// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { GlassPanel, PanelTools, type GlassPanelContent } from "@thock/ui/kit/glass-panel";

const log = vi.hoisted(() => [] as string[]);
const stub = vi.hoisted(() => (id: string, use: (fn: () => void, deps: []) => void) =>
  function Stub({ visible, workspacePath }: GlassPanelContent) {
    use(() => void log.push(`mount ${id}`), []);
    return (
      <GlassPanel main width={440}>
        <header data-panel-grab>{id}<PanelTools /></header>
        {`${id} ${visible ? "on" : "off"} ${workspacePath}`}<button>{`in ${id}`}</button>
      </GlassPanel>
    );
  });
vi.mock("@thock/git/features/git/panel/GitPanel", () => ({ GitPanel: stub("git", (fn, deps) => useEffect(fn, deps)) }));
vi.mock("@thock/files/features/files/panel/FilesGlass", () => ({ FilesGlass: stub("files", (fn, deps) => useEffect(fn, deps)) }));
vi.mock("@thock/terminal/features/terminal/blocks/TerminalGlass", () => ({ TerminalGlass: stub("terminal", (fn, deps) => useEffect(fn, deps)) }));
vi.mock("@/features/tasks/TasksGlass", () => ({ TasksGlass: stub("tasks", (fn, deps) => useEffect(fn, deps)) }));
import { PanelHost } from "./PanelHost";
import { PaneSwitches } from "./PaneSwitches";
import { usePanels, usePanelsStore, type Panels } from "./use-panels";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
let panels: Panels;
function Shell({ path }: { path: string | null }) {
  panels = usePanels();
  return (
    <div className="k-root">
      <textarea aria-label="chat" />
      <PaneSwitches hasProject={path !== null} isShown={panels.isShown} onToggle={panels.toggle} changes={{ files: 2, additions: 12, deletions: 3 }} running={false} />
      <PanelHost panels={panels} workspacePath={path} left={264} corner={<i>window buttons</i>} />
      <div role="dialog">inline dialog</div>
    </div>
  );
}
const render = (path: string | null = "/a") => act(async () => root.render(<Shell path={path} />));
const button = (label: string) => host.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!;
const region = (id: string) => host.querySelector<HTMLElement>(`[data-shell-panel="${id}"]`)!;
const glass = (id: string) => region(id).querySelector<HTMLElement>("[data-panel-frame]")!;
const drag = (el: Element, dx: number, dy: number) =>
  act(async () => {
    const at = (type: string, x: number, y: number) => new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
    el.dispatchEvent(at("pointerdown", 100, 100));
    window.dispatchEvent(at("pointermove", 100 + dx, 100 + dy));
    window.dispatchEvent(at("pointerup", 100 + dx, 100 + dy));
  });
const click = (el: Element) =>
  act(async () => {
    el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    (el as HTMLElement).click();
  });
const press = (el: Element) => act(async () => void el.dispatchEvent(new Event("pointerdown", { bubbles: true })));
const escape = () => act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })));

beforeEach(async () => {
  localStorage.clear();
  Object.assign(window, { innerWidth: 1440, innerHeight: 900 });
  usePanelsStore.setState({ open: [], at: {}, kept: {}, beside: false });
  await i18n.changeLanguage("en");
  log.length = 0;
  // jsdom lays nothing out: every button ends at 1400, every panel is 400 tall.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return (this.hasAttribute("data-pane-switch") ? new DOMRect(1370, 14, 30, 30) : new DOMRect(0, 0, 440, 400)) as DOMRect;
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  vi.restoreAllMocks();
  act(() => root.unmount());
  document.body.replaceChildren();
});

it("starts closed, with nothing mounted", async () => {
  await render();
  expect([panels.open, log]).toEqual([[], []]);
});

it("a button shows its panel next to the others and puts it away; one opened before stays mounted", async () => {
  await render();
  await click(button("Git (2)"));
  expect(host.textContent).toContain("git on /a");
  await click(button("Files"));
  expect([panels.open, host.textContent?.includes("git on")]).toEqual([["changes", "files"], true]);
  await click(button("Git (2)"));
  expect([panels.open, host.textContent?.includes("git off")]).toEqual([["files"], true]);
  await click(button("Git (2)"));
  expect(log).toEqual(["mount git", "mount files"]);
});

it("a press elsewhere leaves it open; a press on one brings it in front", async () => {
  await render();
  await click(button("Files"));
  await click(button("Git (2)"));
  await press(host.querySelector("textarea")!);
  expect(panels.open).toEqual(["files", "changes"]);
  await press(glass("files"));
  expect(panels.open).toEqual(["changes", "files"]);
  expect(Number(region("files").style.zIndex)).toBeGreaterThan(Number(region("changes").style.zIndex));
});

it("Esc closes the one in front, but not from the message being written", async () => {
  await render();
  await click(button("Git (2)"));
  await click(button("Files"));
  host.querySelector("textarea")!.focus();
  await escape();
  expect(panels.open).toEqual(["changes", "files"]);
  button("Files").focus();
  await escape();
  expect(panels.open).toEqual(["changes"]);
});

it("is moved by its header and stays there; from its button it comes back in its place", async () => {
  await render();
  await click(button("Files"));
  const first = region("files").getAttribute("style");
  await drag(region("files").querySelector("header")!, -300, 120);
  const moved = region("files").getAttribute("style");
  expect([region("files").style.top, moved === first]).toEqual(["172px", false]);
  await click(button("Git (2)"));
  expect(region("files").getAttribute("style")).toBe(moved);
  await click(button("Files"));
  await click(button("Git (2)"));
  await click(button("Files"));
  expect(region("files").getAttribute("style")).toBe(first);
});

it("a pull on an edge resizes it, also from the keyboard, and it is remembered; two clicks undo it", async () => {
  await render();
  await click(button("Files"));
  const edge = region("files").querySelector('[data-panel-edge="w"]')!;
  await drag(edge, -60, 0);
  expect(glass("files").style.width).toBe("500px");
  await act(async () => void edge.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })));
  expect(glass("files").style.width).toBe("476px");
  expect(JSON.parse(localStorage.getItem("thock.shell.panels")!)).toEqual({ files: { w: 476 } });
  await act(async () => void edge.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  expect(glass("files").style.width).toBe("440px");
});

it("kept beside the chat it takes its room and the window's corner, without starting again", async () => {
  await render();
  await click(button("Git (2)"));
  const root = host.querySelector<HTMLElement>(".k-root")!;
  expect(host.textContent).not.toContain("window buttons");
  await click(region("changes").querySelector('[aria-label="Keep beside the chat"]')!);
  expect([root.style.getPropertyValue("--k-dock"), usePanelsStore.getState().beside]).toEqual(["448px", true]);
  expect(region("changes").textContent).toContain("window buttons");
  // Not the one Esc closes, unless the focus is in it.
  await escape();
  expect(panels.open).toEqual(["changes"]);
  await click(region("changes").querySelector('[aria-label="Let it float"]')!);
  expect([root.style.getPropertyValue("--k-dock"), usePanelsStore.getState().beside]).toEqual(["0px", false]);
  await click(region("changes").querySelector('[aria-label="Close"]')!);
  expect([panels.open, log]).toEqual([[], ["mount git"]]);
});

it("without a project only the tasks are there", async () => {
  await render(null);
  expect([...host.querySelectorAll("[data-pane-switch]")].map((b) => b.getAttribute("aria-label"))).toEqual(["Tasks"]);
  await click(button("Tasks"));
  expect([panels.open, log]).toEqual([["tasks"], ["mount tasks"]]);
});
