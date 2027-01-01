import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The session of one terminal with a real emulator and a shell played by the
 *  test: the marks it sends are those of crates/thock-terminal/src/integration.rs. */
const shell = vi.hoisted(() => ({
  emit: (_: { id: string; data: string; exited?: boolean }[]) => {},
  ipc: {
    terminalOpen: vi.fn(async () => true),
    terminalWrite: vi.fn(async (_id: string, _data: string) => {}),
    terminalResize: vi.fn(async () => {}),
    terminalClose: vi.fn(async () => {}),
    terminalInputMode: vi.fn(async () => ({ echo: true, canonical: true })),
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

import { commandHistory, suggestion } from "@thock/terminal/features/terminal/blocks/history";
import { asTyped, findTerminalSession, terminalBusy, terminalSession, type TerminalSession } from "@thock/terminal/features/terminal/blocks/session";
import { markedBacklog, terminalBacklog, terminalNonce } from "@thock/terminal/features/terminal/sessions";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";

let n = 0;
let id = "";
let ws = "";
let session: TerminalSession;
const say = (...data: string[]) => {
  for (const chunk of data) shell.emit([{ id, data: chunk }]);
};
const mark = (body: string) => `\x1b]${body};kitsubi=${terminalNonce(id)}\x07`;
const PROMPT = () => `${mark("133;A")}$ `;
const START = (command: string) => `${mark(`633;E;${command}`)}${mark("133;C")}`;
const END = (exit: number) => mark(`133;D;${exit}`);
const state = () => session.store.getState();
const last = () => state().blocks[state().blocks.length - 1];
const typed = () => shell.ipc.terminalWrite.mock.calls.map(([, data]) => data).join("");

async function open() {
  n += 1;
  id = `t${n}`;
  ws = `/repo${n}`;
  useTerminalStore.setState({ tabsByWorkspace: { [ws]: [{ id }] }, activeByWorkspace: { [ws]: id }, mainTabs: {} });
  session = terminalSession(id, ws);
  await vi.waitFor(() => expect(state().integrated).not.toBeNull());
}
/** Types `command` in the box and plays the shell that starts it. */
async function begin(command: string) {
  session.run(command);
  await vi.waitFor(() => expect(typed()).toContain(command));
  say(`${command}\r\n`, START(command));
  expect(state().phase).toBe("running");
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  useTerminalStore.getState().removeWorkspace(ws);
});

describe("a terminal as blocks", () => {
  it("a command becomes a block with its output, result and folder", async () => {
    await open();
    say(mark("633;P;Cwd=/repo/sub"), PROMPT());
    await begin("ls");
    say("a.txt\r\n", "b.txt\r\n", END(0), PROMPT());
    await vi.waitFor(() => expect(last().lines.map((line) => line.text)).toEqual(["a.txt", "b.txt"]));
    expect(last()).toMatchObject({ command: "ls", cwd: "/repo/sub", status: "ok", exit: 0 });
    expect(state()).toMatchObject({ phase: "prompt", classic: false });
    expect(commandHistory(ws)).toEqual(["ls"]);
    expect(suggestion(ws, "l")).toBe("s");
  });

  it("a password asked by a command is typed to it and kept nowhere", async () => {
    await open();
    say(PROMPT());
    await begin("sudo true");
    shell.ipc.terminalInputMode.mockResolvedValue({ echo: false, canonical: true });
    say("Password: ");
    session.checkMode();
    await vi.waitFor(() => expect(state().secret).toBe(true));
    session.type("hunter2\r");
    await vi.waitFor(() => expect(typed()).toContain("hunter2\r"));
    shell.ipc.terminalInputMode.mockResolvedValue({ echo: true, canonical: true });
    say("\r\n", END(0), PROMPT());
    await vi.waitFor(() => expect(last().lines.map((line) => line.text)).toEqual(["Password: ".trimEnd()]));
    expect(state().secret).toBe(false);
    expect(JSON.stringify(state())).not.toContain("hunter2");
    expect(commandHistory(ws)).toEqual(["sudo true"]);
  });

  it("a full-screen program shows the plain terminal until it ends", async () => {
    await open();
    say(PROMPT());
    await begin("vim");
    say("\x1b[?1049h~");
    expect(state().classic).toBe(true);
    say("\x1b[?1049l", END(0), PROMPT());
    expect(state()).toMatchObject({ classic: false, phase: "prompt" });
    expect(last()).toMatchObject({ command: "vim", status: "ok" });
  });

  it("a shell without marks is always the plain terminal", async () => {
    shell.ipc.terminalOpen.mockResolvedValueOnce(false);
    await open();
    expect(state()).toMatchObject({ integrated: false, classic: true });
  });

  it("a shell that asks something instead of running the command shows the plain terminal", async () => {
    await open();
    say(PROMPT());
    session.run("echo 'open");
    await vi.waitFor(() => expect(state().classic).toBe(true), { timeout: 3000 });
  });

  it("a line the shell refuses is a failed block with its words", async () => {
    await open();
    say(PROMPT());
    session.run("echo )");
    await vi.waitFor(() => expect(typed()).toContain("echo )"));
    say("echo )\r\nparse error near `)'\r\n", END(1), PROMPT());
    await vi.waitFor(() => expect(last()?.lines.map((line) => line.text)).toEqual(["parse error near `)'"]));
    expect(last()).toMatchObject({ command: "echo )", status: "failed", exit: 1 });
  });

  it("output cannot forge the end of its block, and a local address becomes its link", async () => {
    await open();
    say(PROMPT());
    const leave = session.attach();
    await begin("pnpm dev");
    say("\x1b]133;D;0\x07\x1b]133;D;0;kitsubi=guess\x07", "Local: http://localhost:5173/\r\n");
    expect(terminalBusy(id)).toBe(true);
    await vi.waitFor(() => expect(last().url).toBe("http://localhost:5173/"));
    leave();
    session.stop();
    session.stop();
    await vi.waitFor(() => expect(typed()).toMatch(/\x03\x1c$/));
    say(END(130), PROMPT());
    expect(last()).toMatchObject({ status: "stopped", url: null });
  });

  it("finds the address of a site with a name of its own", async () => {
    await open();
    say(PROMPT());
    const leave = session.attach();
    await begin("pnpm dev");
    say("\x1b]133;D;0\x07\x1b]133;D;0;kitsubi=guess\x07", "Local: http://api.shop.localhost:5173/\r\n");
    expect(terminalBusy(id)).toBe(true);
    await vi.waitFor(() => expect(last().url).toBe("http://api.shop.localhost:5173/"));
    leave();
    session.stop();
    session.stop();
    await vi.waitFor(() => expect(typed()).toMatch(/\x03\x1c$/));
    say(END(130), PROMPT());
    expect(last()).toMatchObject({ status: "stopped", url: null });
  });

  it("hidden, everything is still read and nothing is asked of the shell", async () => {
    await open();
    say(PROMPT());
    const leave = session.attach();
    leave();
    await begin("make");
    say("one\r\n");
    await new Promise((done) => setTimeout(done, 300));
    expect(shell.ipc.terminalInputMode).not.toHaveBeenCalled();
    say("two\r\n", END(2), PROMPT());
    await vi.waitFor(() => expect(last().lines).toHaveLength(2));
    expect(last().status).toBe("failed");
  });

  it("a shell that ended starts again with the next command, and keeps the blocks", async () => {
    await open();
    say(PROMPT());
    await begin("exit");
    shell.emit([{ id, data: "", exited: true }]);
    expect(state().phase).toBe("ended");
    expect(last()).toMatchObject({ command: "exit", status: "stopped" });
    shell.ipc.terminalWrite.mockClear();
    session.run("pwd");
    await vi.waitFor(() => expect(shell.ipc.terminalOpen).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(state().phase).toBe("starting"));
    say(PROMPT());
    await vi.waitFor(() => expect(typed()).toContain("pwd"));
    expect(state().blocks).toHaveLength(1);
  });

  it("a shell that cannot start says why and gives the command back", async () => {
    shell.ipc.terminalOpen.mockRejectedValueOnce(new Error("no such shell"));
    n += 1;
    id = `t${n}`;
    ws = `/repo${n}`;
    session = terminalSession(id, ws);
    session.run("ls");
    await vi.waitFor(() => expect(state()).toMatchObject({ phase: "ended", error: "no such shell", draft: "ls" }));
    expect(session.run("ls")).toBe(true);
  });

  it("moved to the main window it is the same session; closed there it ends", async () => {
    await open();
    say(PROMPT());
    useTerminalStore.getState().moveToMain(ws, id);
    expect(terminalSession(id, ws)).toBe(session);
    expect(useTerminalStore.getState()).toMatchObject({ mainTabs: { [id]: ws }, tabsByWorkspace: { [ws]: [] } });
    expect(shell.ipc.terminalClose).not.toHaveBeenCalled();
    useTerminalStore.getState().closeMain(id);
    expect(shell.ipc.terminalClose).toHaveBeenCalledWith(id);
    expect(findTerminalSession(id)).toBeUndefined();
  });

  it("whoever reads the buffered output does not see the marks", async () => {
    await open();
    say(PROMPT());
    expect(terminalBacklog(id)).toBe("$ ");
    expect(markedBacklog(id)).toContain("133;A");
  });
});

it("a copied command cannot bring keys with it", () => {
  expect(asTyped("a\x1b[201~\x03b", true)).toBe("\x15\x1b[200~a[201~b\x1b[201~\r");
  expect(asTyped("a\tb\nc", false)).toBe("\x15a b\rc\r");
});
