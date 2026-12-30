import { createStore, type StoreApi } from "zustand/vanilla";
import { ipc } from "@thock/ipc";
import { terminalTheme } from "../appearance";
import { createInputQueue, type TerminalInputQueue } from "../input-queue";
import {
  hasTerminalSession,
  markedBacklog,
  markTerminalClosed,
  markTerminalOpened,
  openTerminalSession,
  setTerminalObserver,
  terminalNonce,
  terminalOutputReady,
} from "../sessions";
import { loadXterm, type XtermModules } from "../xterm-loader";
import { rememberCommand } from "./history";
import { KITTY_KEYS, MarkScanner, type TermEvent } from "./marks";
import { createScreen, type OutputLine, type Screen } from "./screen";

/**
 * One terminal as a list of commands. A session lives from the opening of its
 * tab to its end, whatever is on screen: the panel can be hidden, or the
 * terminal moved to the main window, and the blocks are still there. It is the
 * one listener of its output, and the one that answers a program's questions.
 *
 * What cannot be a block falls back to the plain terminal (`classic`): a shell
 * without marks, a full-screen program, one that reads single keys, and a shell
 * that stays silent when a mark is due (it is asking something).
 */
export type BlockStatus = "running" | "ok" | "failed" | "stopped";

export interface CommandBlock {
  id: number;
  command: string;
  cwd: string;
  status: BlockStatus;
  startedAt: number;
  endedAt: number | null;
  exit: number | null;
  lines: OutputLine[];
  /** Older lines were dropped. */
  truncated: boolean;
  /** A page served on this computer, printed while running. */
  url: string | null;
  /** The user's word on showing the output; until then its length decides. */
  open?: boolean;
}

/** `submitted`: the command was typed and the shell has not started it yet. */
export type Phase = "starting" | "prompt" | "submitted" | "running" | "ended";

export interface TerminalState {
  phase: Phase;
  /** Null until the shell is open. */
  integrated: boolean | null;
  classic: boolean;
  /** The running program hides what is typed. */
  secret: boolean;
  cwd: string;
  blocks: CommandBlock[];
  /** Older commands no longer kept. */
  dropped: number;
  /** What is in the command box. Never what is typed while `secret`. */
  draft: string;
  error: string | null;
}

export const MAX_BLOCKS = 100;
export const MAX_LINES = 10_000;
/** Rows of the terminal while its commands are blocks. */
export const BLOCK_ROWS = 30;

const REFRESH_MS = 100;
/** A shell can take its time to start; at the prompt it answers at once. */
const START_STALL_MS = 3000;
const PROMPT_STALL_MS = 1000;
/** A shell switches the terminal's mode around every command: only a mode
 *  still there after this long is the program's. */
const MODE_SETTLE_MS = 200;
const MAX_REFUSED_CHARS = 20_000;

const ALTERNATE = new Set([47, 1047, 1049]);
const PASTE = 2004;
const LOCAL_URL = /https?:\/\/(?:(?:[a-z\d_-]+\.)*localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d{1,5})?(?:\/[^\s"'<>)\]]*)?/;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Terminals with a command running, id → project. */
export const runningTerminals = createStore<Readonly<Record<string, string>>>(() => ({}));

function noteRunning(id: string, workspacePath: string, running: boolean): void {
  const { [id]: known, ...others } = runningTerminals.getState();
  if ((known !== undefined) === running) return;
  runningTerminals.setState(running ? { ...others, [id]: workspacePath } : others, true);
}

export class TerminalSession {
  readonly store: StoreApi<TerminalState>;
  private xterm: XtermModules | null = null;
  private scanner: MarkScanner;
  private cols = 80;
  private rows = BLOCK_ROWS;
  private closed = false;
  /** Output is read from here on (before, sessions.ts keeps it). */
  private live = false;
  private views = 0;
  private nextId = 1;

  /** Everything printed outside a command: the prompt, never shown. */
  private prompt: Screen | null = null;
  private running: { id: number; screen: Screen; signals: number; url: boolean; scanned: number } | null = null;
  private alternate = false;
  private interactive = false;
  /** The shell takes a pasted text whole. */
  private paste = false;
  private marked = "";
  private sent = "";
  private refused = "";
  private lastExit: number | null = null;
  private queued: string | null = null;
  /** The prompt is there: what is typed goes to the shell, not to what it is still doing. */
  private ready = false;
  /** The command was already typed again in a new shell. */
  private again = false;

  private stalled = false;
  private stallTimer: ReturnType<typeof setTimeout> | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private modeTimer: ReturnType<typeof setTimeout> | undefined;
  /** The block last seen reading single keys. */
  private rawBlock: number | null = null;
  private dirty = false;
  private readonly input: TerminalInputQueue;

  constructor(readonly id: string, readonly workspacePath: string) {
    this.store = createStore<TerminalState>(() => ({
      phase: "starting",
      integrated: null,
      classic: false,
      secret: false,
      cwd: workspacePath,
      blocks: [],
      dropped: 0,
      draft: "",
      error: null,
    }));
    this.store.subscribe(({ phase }) => noteRunning(id, workspacePath, phase === "running" && !this.closed));
    this.scanner = new MarkScanner(terminalNonce(id));
    this.input = createInputQueue({
      write: async (data) => {
        try {
          await ipc.terminalWrite(id, data);
        } catch (error) {
          if (!errorText(error).includes("Terminal session not found")) this.patch({ error: errorText(error) });
          throw error;
        }
      },
      isSessionGone: (error) => errorText(error).includes("Terminal session not found"),
      // Not typed again into a new shell: `onExit` decides what to do.
      reopen: () => {
        this.onExit();
        return Promise.reject(new Error("the shell has ended"));
      },
    });
    setTerminalObserver(id, {
      output: (data) => {
        if (this.live) this.feed(data);
      },
      exited: () => {
        if (this.live) this.onExit();
      },
      resized: (cols, rows) => this.setSize(cols, rows),
      closed: () => this.close(),
    });
    void this.start();
  }

  /* ---------------- what the view does ---------------- */

  /** A view is on screen; returns the way to say it no longer is. */
  attach(): () => void {
    this.views += 1;
    if (this.views === 1) {
      if (this.dirty) this.refresh();
      this.checkMode();
    }
    return () => {
      this.views -= 1;
      if (this.views > 0) return;
      clearTimeout(this.refreshTimer);
      clearTimeout(this.modeTimer);
      this.refreshTimer = undefined;
      this.modeTimer = undefined;
    };
  }

  setDraft(draft: string): void {
    this.patch({ draft });
  }

  /** Runs a command, or starts the shell again when it has ended. False when
   *  another one comes first and this was not taken. */
  run(text: string): boolean {
    const { phase } = this.store.getState();
    const command = text.replace(/\r\n?/g, "\n").trim();
    if (phase === "running" || phase === "submitted" || this.queued) return false;
    if (phase === "prompt" && this.ready) {
      if (command) this.send(command);
      return true;
    }
    this.queued = command || null;
    if (phase === "ended") void this.start();
    return true;
  }

  /** Text for the running program, as typed. */
  type(data: string): void {
    void this.input.send(data);
  }

  /** Asks the running program to stop, then insists. Ctrl+C first. */
  stop(): void {
    if (!this.running) return;
    this.running.signals += 1;
    this.type(this.running.signals === 1 ? "\x03" : "\x1c");
  }

  clear(): void {
    this.set((s) => ({ blocks: s.blocks.filter((block) => block.status === "running"), dropped: 0 }));
  }

  toggle(id: number, open: boolean): void {
    this.patchBlock(id, { open });
  }

  /** The size of the terminal in the block view. */
  resize(cols: number): void {
    if (cols === this.cols && this.rows === BLOCK_ROWS) return;
    this.setSize(cols, BLOCK_ROWS);
    if (hasTerminalSession(this.id)) void ipc.terminalResize(this.id, cols, BLOCK_ROWS).catch(() => {});
  }

  /** Asks how the running program reads the keyboard. The box calls it on
   *  every key: a password must not stay in sight. */
  checkMode(): void {
    const block = this.running?.id;
    if (block === undefined || this.closed) return;
    void ipc.terminalInputMode(this.id).then(
      (mode) => {
        if (!mode || this.closed || this.running?.id !== block) return;
        if (this.store.getState().secret === mode.echo) this.patch({ secret: !mode.echo });
        if (mode.canonical) {
          this.rawBlock = null;
        } else if (this.rawBlock === block) {
          this.interactive = true;
          this.updateClassic();
        } else {
          this.rawBlock = block;
          this.scheduleModeCheck();
        }
      },
      () => {},
    );
  }

  /* ---------------- life ---------------- */

  private async start(): Promise<void> {
    this.patch({ phase: "starting", error: null, secret: false });
    this.scanner = new MarkScanner(terminalNonce(this.id));
    try {
      await terminalOutputReady();
      const [integrated, xterm] = await Promise.all([
        openTerminalSession({ id: this.id, cwd: this.workspacePath, cols: this.cols, rows: this.rows }).then((marks) => {
          // Closed while it was opening: that shell belongs to nobody.
          if (this.closed) void ipc.terminalClose(this.id).catch(() => {});
          else markTerminalOpened(this.id);
          return marks;
        }),
        loadXterm(),
      ]);
      if (this.closed) return;
      this.xterm = xterm;
      if (!integrated) {
        this.patch({ integrated, phase: "prompt" });
        this.updateClassic();
        if (this.queued) this.type(asTyped(this.queued, false));
        this.queued = null;
        return;
      }
      this.patch({ integrated });
      // The view was measured meanwhile, or the shell was already open with another size.
      void ipc.terminalResize(this.id, this.cols, this.rows).catch(() => {});
      if (!this.live) {
        this.live = true;
        if (this.store.getState().phase === "starting") this.watchStall(START_STALL_MS);
        this.feed(markedBacklog(this.id));
      } else if (this.store.getState().phase === "starting") this.watchStall(START_STALL_MS);
      if (!hasTerminalSession(this.id)) this.onExit();
    } catch (error) {
      if (this.closed) return;
      this.giveBack();
      this.patch({ phase: "ended", error: errorText(error) });
    }
  }

  private onExit(): void {
    const { phase } = this.store.getState();
    if (this.closed || phase === "ended") return;
    markTerminalClosed(this.id);
    clearTimeout(this.stallTimer);
    this.stalled = false;
    if (this.running) this.finish(null);
    this.prompt?.dispose();
    this.prompt = null;
    this.ready = false;
    this.giveBack();
    this.patch({ phase: "ended", secret: false });
    this.updateClassic();
    // It was already gone when the command was typed: run it in a new one.
    if (phase === "submitted" && !this.again) {
      this.again = true;
      this.run(this.sent);
    }
  }

  /** A command that found no shell goes back to the box. */
  private giveBack(): void {
    if (this.queued && !this.store.getState().draft) this.patch({ draft: this.queued });
    this.queued = null;
  }

  private close(): void {
    this.closed = true;
    noteRunning(this.id, this.workspacePath, false);
    clearTimeout(this.stallTimer);
    clearTimeout(this.refreshTimer);
    clearTimeout(this.modeTimer);
    this.running?.screen.dispose();
    this.prompt?.dispose();
    this.running = null;
    this.prompt = null;
    if (sessions.get(this.id) === this) sessions.delete(this.id);
  }

  /* ---------------- output ---------------- */

  private feed(data: string): void {
    for (const event of this.scanner.push(data)) this.handle(event);
  }

  private handle(event: TermEvent): void {
    switch (event.type) {
      case "data":
        if (this.running) {
          this.running.screen.write(event.data, this.onOutput);
          return;
        }
        if (this.store.getState().phase === "submitted") {
          this.refused = (this.refused + event.data).slice(-MAX_REFUSED_CHARS);
        }
        (this.prompt ??= this.newScreen(0)).write(event.data);
        return;
      case "mode":
        this.onMode(event.code, event.on);
        return;
      case "command":
        this.marked = event.text;
        return;
      case "cwd":
        if (event.path !== this.store.getState().cwd) this.patch({ cwd: event.path });
        return;
      case "start":
        this.onStart();
        return;
      case "end":
        this.lastExit = event.exit;
        if (this.running) this.finish(event.exit);
        return;
      case "prompt":
        this.onPrompt();
    }
  }

  private onStart(): void {
    if (this.running) {
      // bash runs the lines of a pasted text one by one: still one block.
      const { id } = this.running;
      const block = this.store.getState().blocks.find((b) => b.id === id);
      if (block && this.marked && !block.command.includes(this.marked)) {
        this.patchBlock(id, { command: `${block.command}\n${this.marked}` });
      }
      return;
    }
    // What was typed in the box is exact; a line finished in the plain terminal is not it any more.
    const command = (this.stalled ? "" : this.sent) || this.marked || this.sent;
    this.marked = "";
    this.sent = "";
    this.settle();
    this.ready = false;
    this.again = false;
    this.alternate = false;
    this.interactive = false;
    this.rawBlock = null;
    rememberCommand(this.workspacePath, command);
    const id = this.nextId++;
    this.running = { id, screen: this.newScreen(), signals: 0, url: false, scanned: -1 };
    this.set((s) => ({
      phase: "running",
      blocks: [...s.blocks, {
        id, command, cwd: s.cwd, status: "running", startedAt: Date.now(), endedAt: null,
        exit: null, lines: [], truncated: false, url: null,
      }],
    }));
    this.updateClassic();
    this.trim();
    this.scheduleModeCheck();
  }

  private finish(exit: number | null): void {
    const running = this.running;
    if (!running) return;
    this.running = null;
    this.alternate = false;
    this.interactive = false;
    clearTimeout(this.modeTimer);
    this.modeTimer = undefined;
    const { id, screen } = running;
    const command = this.store.getState().blocks.find((block) => block.id === id)?.command;
    this.patchBlock(id, { status: statusOf(exit), exit, endedAt: Date.now(), url: null });
    this.patch({ phase: "prompt", secret: false });
    this.updateClassic();
    if (exit === 0 && (command === "clear" || command === "reset")) {
      screen.dispose();
      this.clear();
      return;
    }
    // Its last lines may still be waiting in the emulator.
    screen.write("", () => {
      if (this.closed) return;
      this.patchBlock(id, screen.read());
      screen.dispose();
      this.trim();
    });
  }

  private onPrompt(): void {
    if (this.running) this.finish(null);
    const refused = this.store.getState().phase === "submitted";
    if (refused) this.addRefused();
    this.settle();
    this.lastExit = null;
    this.ready = true;
    this.patch({ phase: "prompt" });
    this.updateClassic();
    if (this.queued) {
      const next = this.queued;
      this.queued = null;
      this.send(next);
    }
  }

  /** A line the shell would not run (a syntax error): its words are after the
   *  echo of the line. */
  private addRefused(): void {
    const exit = this.lastExit;
    const screen = this.newScreen();
    const block: CommandBlock = {
      id: this.nextId++, command: this.sent, cwd: this.store.getState().cwd, status: statusOf(exit ?? 1),
      startedAt: Date.now(), endedAt: Date.now(), exit, lines: [], truncated: false, url: null,
    };
    rememberCommand(this.workspacePath, this.sent);
    this.set((s) => ({ blocks: [...s.blocks, block] }));
    screen.write(afterEcho(this.refused), () => {
      if (!this.closed) this.patchBlock(block.id, screen.read());
      screen.dispose();
    });
    this.sent = "";
    this.trim();
  }

  private onMode(code: number, on: boolean): void {
    if (!this.running) {
      if (code === PASTE) this.paste = on;
      return;
    }
    if (ALTERNATE.has(code)) this.alternate = on;
    // It reads keys, the mouse or whole pastes by itself: a prompt, an agent, a
    // menu. It stays the plain terminal until it ends, or every line it asks
    // would switch the view back and forth.
    else if (on) this.interactive = true;
    else if (code === KITTY_KEYS) return;
    this.updateClassic();
  }

  /* ---------------- helpers ---------------- */

  private send(command: string): void {
    this.ready = false;
    this.sent = command;
    this.marked = "";
    this.refused = "";
    this.lastExit = null;
    this.patch({ phase: "submitted" });
    this.watchStall(PROMPT_STALL_MS);
    this.type(asTyped(command, this.paste));
  }

  private watchStall(ms: number): void {
    clearTimeout(this.stallTimer);
    this.stallTimer = setTimeout(() => {
      this.stalled = true;
      this.updateClassic();
    }, ms);
  }

  private settle(): void {
    clearTimeout(this.stallTimer);
    this.stalled = false;
  }

  private newScreen(scrollback?: number): Screen {
    return createScreen({
      // Only reached once the modules are there: output is read after `start`.
      Terminal: this.xterm!.Terminal,
      cols: this.cols,
      rows: this.rows,
      scrollback,
      reply: (data) => this.type(data),
      colors: terminalTheme,
    });
  }

  private setSize(cols: number, rows: number): void {
    this.cols = cols;
    this.rows = rows;
    this.running?.screen.resize(cols, rows);
    this.prompt?.resize(cols, rows);
  }

  private readonly onOutput = () => {
    if (this.closed) return;
    this.dirty = true;
    if (this.views === 0) return;
    this.refreshTimer ??= setTimeout(() => this.refresh(), REFRESH_MS);
    this.scheduleModeCheck();
  };

  private refresh(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = undefined;
    this.dirty = false;
    const running = this.running;
    if (!running) return;
    const output = running.screen.read();
    const patch: Partial<CommandBlock> = { ...output };
    if (!running.url) {
      const found = output.lines.find((line) => line.id >= running.scanned && LOCAL_URL.test(line.text));
      running.scanned = output.lines[output.lines.length - 1]?.id ?? running.scanned;
      if (found) {
        running.url = true;
        // Every address of this computer is not one a browser can open.
        patch.url = LOCAL_URL.exec(found.text)![0].replace(/0\.0\.0\.0|\[::\]/, "localhost");
      }
    }
    this.patchBlock(running.id, patch);
  }

  private scheduleModeCheck(): void {
    if (this.views === 0) return;
    this.modeTimer ??= setTimeout(() => {
      this.modeTimer = undefined;
      this.checkMode();
    }, MODE_SETTLE_MS);
  }

  private updateClassic(): void {
    const { integrated, classic } = this.store.getState();
    const next = integrated === false || this.stalled || (this.running !== null && (this.alternate || this.interactive));
    if (next !== classic) this.patch({ classic: next });
  }

  /** Bounds what a long-lived terminal keeps. */
  private trim(): void {
    this.set((s) => {
      let lines = s.blocks.reduce((sum, block) => sum + block.lines.length, 0);
      let drop = 0;
      while (drop < s.blocks.length - 1 && (s.blocks.length - drop > MAX_BLOCKS || lines > MAX_LINES)) {
        lines -= s.blocks[drop].lines.length;
        drop += 1;
      }
      return drop === 0 ? s : { blocks: s.blocks.slice(drop), dropped: s.dropped + drop };
    });
  }

  private set(change: (state: TerminalState) => Partial<TerminalState>): void {
    if (!this.closed) this.store.setState(change);
  }

  private patch(change: Partial<TerminalState>): void {
    this.set(() => change);
  }

  private patchBlock(id: number, change: Partial<CommandBlock>): void {
    this.set((s) => ({ blocks: s.blocks.map((block) => (block.id === id ? { ...block, ...change } : block)) }));
  }
}

/** 130 is Ctrl+C; null, a shell that ended first. Neither is a failure. */
function statusOf(exit: number | null): BlockStatus {
  if (exit === 0) return "ok";
  return exit === null || exit === 130 ? "stopped" : "failed";
}

/** The keys that run `command`: whatever is on the line goes first, and the
 *  text is pasted, so the shell completes and expands nothing in it. */
export function asTyped(command: string, paste: boolean): string {
  // Control characters in a copied command would be keys.
  const text = command.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
  const typed = paste ? `\x1b[200~${text}\x1b[201~` : text.replaceAll("\t", " ").replaceAll("\n", "\r");
  return `\x15${typed}\r`;
}

/** The shells switch pasting off when they take the line; fish does it before
 *  it writes the line once more. */
export function afterEcho(output: string): string {
  const off = output.lastIndexOf("\x1b[?2004l");
  const rest = off < 0 ? output : output.slice(off + 8);
  if (off >= 0 && !rest.includes("\x1b[?2004h")) return rest.replace(/^[\r\n]+/, "");
  return rest.slice(rest.indexOf("\n") + 1);
}

const sessions = new Map<string, TerminalSession>();

/** The session of a tab; the first time, its shell starts. */
export function terminalSession(id: string, workspacePath: string): TerminalSession {
  let session = sessions.get(id);
  if (!session) {
    session = new TerminalSession(id, workspacePath);
    sessions.set(id, session);
  }
  return session;
}

/** The session of a tab if there is one: this never starts a shell. */
export function findTerminalSession(id: string): TerminalSession | undefined {
  return sessions.get(id);
}

/** Whether a command is running in the terminal `id`. */
export function terminalBusy(id: string): boolean {
  return sessions.get(id)?.store.getState().phase === "running";
}
