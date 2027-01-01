// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";

/** The Terminal panel as the user meets it: a real session and emulator, the
 *  shell played by the test. */
const shell = vi.hoisted(() => ({
  emit: (_: { id: string; data: string; exited?: boolean }[]) => {},
  ipc: {
    terminalOpen: vi.fn(async () => true),
    terminalWrite: vi.fn(async (_id: string, _data: string) => {}),
    terminalResize: vi.fn(async () => {}),
    terminalClose: vi.fn(async () => {}),
    terminalInputMode: vi.fn(async () => ({ echo: true, canonical: true })),
    gitRepositorySummaries: vi.fn(async () => [{ path: "/repo", branch: "feat/x", changed: 0, untracked: 0 }]),
  },
}));
vi.mock("@thock/ipc", () => ({ ipc: shell.ipc }));
vi.mock("@thock/ipc/events", () => ({
  listenTerminalOutput: vi.fn(async (cb: typeof shell.emit) => {
    shell.emit = cb;
    return () => {};
  }),
}));
vi.mock("@thock/terminal/features/terminal/xterm-loader", () => ({
  loadXterm: async () => {
    const mod = (await import("@xterm/xterm")) as unknown as { Terminal?: unknown; default?: { Terminal: unknown } };
    return { Terminal: mod.Terminal ?? mod.default!.Terminal };
  },
}));
vi.mock("@thock/terminal/features/terminal/TerminalView", () => ({
  TerminalView: () => <div data-testid="classic" />,
}));

import { durationText } from "@thock/terminal/features/terminal/blocks/CommandBlockRow";
import { findTerminalSession } from "@thock/terminal/features/terminal/blocks/session";
import { TerminalGlass } from "@thock/terminal/features/terminal/blocks/TerminalGlass";
import { terminalNonce } from "@thock/terminal/features/terminal/sessions";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";
import { closeHandoff, useHandoff } from "@thock/workbench/handoff";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
let n = 0;
let ws = "";
const onClose = vi.fn();
const show = (visible = true) => act(async () => root.render(<TerminalGlass workspacePath={ws} visible={visible} onClose={onClose} />));
const settle = (check: () => void) => vi.waitFor(async () => {
  await act(async () => void (await new Promise((done) => setTimeout(done, 5))));
  check();
});
const button = (label: string) => {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find((el) => (el.getAttribute("aria-label") ?? el.textContent)?.startsWith(label));
  if (!found) throw new Error(`no button "${label}"`);
  return found;
};
const click = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent("click", { bubbles: true })));
const box = () => host.querySelector("textarea")!;
const write = (field: HTMLTextAreaElement | HTMLInputElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (field: Element, key: string, more: KeyboardEventInit = {}) =>
  act(async () => void field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })));
const id = () => useTerminalStore.getState().activeByWorkspace[ws];
const mark = (body: string) => `\x1b]${body};kitsubi=${terminalNonce(id())}\x07`;
const say = (data: string) => act(async () => shell.emit([{ id: id(), data }]));
const typed = () => shell.ipc.terminalWrite.mock.calls.map(([, data]) => data).join("");

async function openShell() {
  await act(async () => useTerminalStore.getState().newTab(ws));
  await show();
  await settle(() => expect(findTerminalSession(id())?.store.getState().integrated).toBe(true));
  await say(`${mark("133;A")}$ `);
}
/** Runs `command` from the box; `exit` undefined leaves it running. */
async function run(command: string, output = "", exit?: number) {
  await write(box(), command);
  await press(box(), "Enter");
  await settle(() => expect(typed()).toContain(command));
  await say(`${mark(`633;E;${command}`)}${mark("133;C")}${output}`);
  if (exit !== undefined) await say(`${mark(`133;D;${exit}`)}${mark("133;A")}$ `);
}

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage("en");
  n += 1;
  ws = `/work/shop${n}`;
  host = document.body.appendChild(document.createElement("div"));
  host.className = "k-root";
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  useTerminalStore.getState().removeWorkspace(ws);
  closeHandoff();
});

describe("the Terminal panel", () => {
  it("in a project without terminals starts nothing until asked", async () => {
    await show();
    expect(shell.ipc.terminalOpen).not.toHaveBeenCalled();
    await click(button("New terminal"));
    await settle(() => expect(shell.ipc.terminalOpen).toHaveBeenCalledTimes(1));
  });

  it("a command that fails is a block to pass to an agent, with its output", async () => {
    await openShell();
    await run("pnpm test", "\x1b[31m1 failed\x1b[0m\r\n", 1);
    await settle(() => expect(host.querySelector("[data-output]")?.textContent).toBe("1 failed"));
    expect(host.querySelector("article")?.dataset.status).toBe("failed");
    expect(host.querySelector('[role="tab"]')?.textContent).toBe("pnpm test");
    await click(button("Pass to"));
    const item = useHandoff.getState().request?.item;
    expect(item).toMatchObject({ kind: "text", name: "$ pnpm test" });
    expect(item?.kind === "text" && item.text).toBe(`Directory: ${ws}\nCommand: pnpm test\nResult: exit code 1\n\nOutput:\n1 failed`);
  });

  it("a long output folds to its count of lines and opens on a press", async () => {
    await openShell();
    await run("seq 40", Array.from({ length: 40 }, (_, i) => `${i + 1}\r\n`).join(""), 0);
    await settle(() => expect(button("40 lines")).toBeTruthy());
    expect(host.querySelector("[data-output]")).toBeNull();
    await click(button("40 lines"));
    expect(host.querySelector("[data-output]")?.children).toHaveLength(40);
  });

  it("the box suggests and walks the commands already run here", async () => {
    await openShell();
    await run("git status", "", 0);
    await write(box(), "git");
    expect(host.querySelector("[data-ghost]")?.textContent).toBe(" status");
    await press(box(), "Tab");
    expect(box().value).toBe("git status");
    await write(box(), "ls");
    await press(box(), "ArrowUp");
    expect(box().value).toBe("git status");
    await press(box(), "ArrowDown");
    expect(box().value).toBe("ls");
  });

  it("while a command runs the box writes to it, and Ctrl+C stops it", async () => {
    await openShell();
    await run("cat");
    shell.ipc.terminalWrite.mockClear();
    await write(box(), "hello");
    await press(box(), "Enter");
    await press(box(), "c", { ctrlKey: true });
    await settle(() => expect(typed()).toBe("hello\r\x03"));
  });

  it("a password goes to the program from a hidden field and stays nowhere", async () => {
    await openShell();
    await run("sudo true", "Password: ");
    shell.ipc.terminalInputMode.mockResolvedValue({ echo: false, canonical: true });
    await press(box(), "h");
    await settle(() => expect(host.querySelector('input[type="password"]')).toBeTruthy());
    const field = host.querySelector<HTMLInputElement>('input[type="password"]')!;
    await write(field, "hunter2");
    await press(field, "Enter");
    await settle(() => expect(typed()).toContain("hunter2\r"));
    expect(field.value).toBe("");
    expect(host.innerHTML).not.toContain("hunter2");
    shell.ipc.terminalInputMode.mockResolvedValue({ echo: true, canonical: true });
    await say(`\r\n${mark("133;D;0")}${mark("133;A")}$ `);
    await press(box(), "ArrowUp");
    expect(box().value).toBe("sudo true");
  });

  it("closed and opened again, commands and shell are the same", async () => {
    await openShell();
    await run("pnpm dev", "ready\r\n");
    await show(false);
    expect(host.textContent).toBe("");
    await say("changed\r\n");
    await show();
    await settle(() => expect(host.querySelector("[data-output]")?.textContent).toBe("readychanged"));
    expect(shell.ipc.terminalOpen).toHaveBeenCalledTimes(1);
    expect(shell.ipc.terminalClose).not.toHaveBeenCalled();
  });

  it("a full-screen program takes the glass until it ends", async () => {
    await openShell();
    await run("htop", "\x1b[?1049h");
    expect(host.querySelector('[data-testid="classic"]')).toBeTruthy();
    await say(`\x1b[?1049l${mark("133;D;0")}${mark("133;A")}`);
    expect(host.querySelector('[data-testid="classic"]')).toBeNull();
    expect(host.querySelector("article")?.getAttribute("aria-label")).toBe("htop");
  });

  it("closing a terminal asks first while a command runs", async () => {
    await openShell();
    await run("pnpm dev");
    await click(button("Close terminal"));
    expect(shell.ipc.terminalClose).not.toHaveBeenCalled();
    await click(button("Stop and close"));
    expect(shell.ipc.terminalClose).toHaveBeenCalledTimes(1);
    expect(useTerminalStore.getState().tabsByWorkspace[ws]).toEqual([]);
  });

  it("moves the terminal to the main window without ending it", async () => {
    await openShell();
    const moved = id();
    await click(button("Move to a tab"));
    expect(useTerminalStore.getState().mainTabs).toEqual({ [moved]: ws });
    expect(onClose).toHaveBeenCalled();
    expect(shell.ipc.terminalClose).not.toHaveBeenCalled();
  });
});

it("durations read short in both languages", () => {
  expect(durationText(3140, "en")).toBe("3.1s");
  expect(durationText(3140, "it")).toBe("3,1s");
  expect(durationText(65 * 60_000, "en")).toBe("1h 5m");
});
