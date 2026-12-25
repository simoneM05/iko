// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import type { GlassPanelContent } from "@thock/ui/kit/glass-panel";

const log = vi.hoisted(() => [] as string[]);
const stub = vi.hoisted(() => (id: string, use: (fn: () => void, deps: []) => void) =>
  function Stub({ visible, workspacePath }: GlassPanelContent) {
    use(() => void log.push(`mount ${id}`), []);
    return <section data-panel-glass>{`${id} ${visible ? "on" : "off"} ${workspacePath}`}<button>{`in ${id}`}</button></section>;
  });
vi.mock("@thock/git/features/git/panel/GitPanel", () => ({ GitPanel: stub("git", (fn, deps) => useEffect(fn, deps)) }));
vi.mock("@thock/files/features/files/panel/FilesGlass", () => ({ FilesGlass: stub("files", (fn, deps) => useEffect(fn, deps)) }));
vi.mock("@thock/terminal/features/terminal/blocks/TerminalGlass", () => ({ TerminalGlass: stub("terminal", (fn, deps) => useEffect(fn, deps)) }));
vi.mock("@/features/tasks/TasksGlass", () => ({ TasksGlass: stub("tasks", (fn, deps) => useEffect(fn, deps)) }));
import { PanelHost } from "./PanelHost";
import { PaneSwitches } from "./PaneSwitches";
import { usePanels, type Panels } from "./use-panels";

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
      <PanelHost panels={panels} workspacePath={path} />
      <div role="dialog">inline dialog</div>
    </div>
  );
}
const render = (path: string | null = "/a") => act(async () => root.render(<Shell path={path} />));
const button = (label: string) => host.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!;
/** A real click: the press closes panels before the click is handled. */
const click = (el: Element) =>
  act(async () => {
    el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    (el as HTMLElement).click();
  });
const press = (el: Element) => act(async () => void el.dispatchEvent(new Event("pointerdown", { bubbles: true })));
const escape = () => act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })));

beforeEach(async () => {
  await i18n.changeLanguage("en");
  log.length = 0;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

it("starts closed, with nothing mounted", async () => {
  await render();
  expect([panels.open, log]).toEqual([null, []]);
});

it("a button shows its panel in place of the other and puts it away; one opened before stays mounted", async () => {
  await render();
  await click(button("Git (2)"));
  expect(host.textContent).toContain("git on /a");
  await click(button("Files"));
  expect([panels.open, host.textContent?.includes("git off")]).toEqual(["files", true]);
  await click(button("Files"));
  expect(panels.open).toBeNull();
  await click(button("Git (2)"));
  expect(log).toEqual(["mount git", "mount files"]);
});

it("a press elsewhere in the window closes it; one in the panel, a menu or a dialog does not", async () => {
  await render();
  await click(button("Files"));
  await press([...host.querySelectorAll("button")].find((b) => b.textContent === "in files")!);
  await press(host.querySelector('[role="dialog"]')!);
  // Menus and confirmations are drawn at the end of the page.
  await press(document.body.appendChild(document.createElement("div")));
  expect(panels.open).toBe("files");
  await press(host.querySelector("textarea")!);
  expect(panels.open).toBeNull();
});

it("Esc closes it, but not from the message being written", async () => {
  await render();
  await click(button("Files"));
  host.querySelector("textarea")!.focus();
  await escape();
  expect(panels.open).toBe("files");
  button("Files").focus();
  await escape();
  expect(panels.open).toBeNull();
});

it("without a project only the tasks are there", async () => {
  await render(null);
  expect([...host.querySelectorAll("[data-pane-switch]")].map((b) => b.getAttribute("aria-label"))).toEqual(["Tasks"]);
  await click(button("Tasks"));
  expect([panels.open, log]).toEqual(["tasks", ["mount tasks"]]);
});
