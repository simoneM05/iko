// #102: the artifact panel opens the right page. Code while a page is being
// written, pages made by commands (builds), and templates that a build
// replaces, against a fake backend that keeps file dates like a disk.
// Default (jsdom) environment: it drives the real stores, whose imports
// (i18n, file tree) expect a document, like follow-edits.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Artifact, ArtifactFound, Message } from "@thock/ipc";

const backend = vi.hoisted(() => ({
  files: new Map<string, string>(),
  born: new Map<string, number>(),
  changed: new Map<string, number>(),
  versions: new Map<string, string[]>(),
  added: new Map<string, number>(),
  sessions: new Map<string, string | null>(),
  forgotten: [] as string[],
  scans: [] as Array<{ root: string; folders: string[]; deep: boolean }>,
}));
vi.mock("@thock/ipc/platform", async (load) => ({
  ...(await load<typeof import("@thock/ipc/platform")>()),
  isWeb: false,
}));
vi.mock("@thock/ipc", async (load) => {
  const real = await load<typeof import("@thock/ipc")>();
  const view = (path: string): Artifact => {
    const versions = backend.versions.get(path) ?? [];
    const text = backend.files.get(path) ?? "";
    return {
      path, name: path.split("/").pop()!, title: path, session: backend.sessions.get(path) ?? null, workspace: "/casco",
      createdAt: backend.added.get(path)!, updatedAt: backend.added.get(path)!,
      versions: versions.map((_, i) => ({ n: i + 1, at: 1 })),
      current: versions.indexOf(text) + 1 || null,
      hasScripts: text.includes("<script"), placeholder: text.includes("/*BUNDLE*/"), missing: false, publishedUrl: null,
    };
  };
  const track = async (path: string, session: string | null) => {
    const text = backend.files.get(path);
    if (text === undefined) throw new Error("not found");
    const versions = backend.versions.get(path) ?? [];
    if (!versions.includes(text)) backend.versions.set(path, [...versions, text]);
    backend.sessions.set(path, backend.sessions.get(path) ?? session);
    if (!backend.added.has(path)) backend.added.set(path, Date.now());
    return view(path);
  };
  const hidden = (path: string) => path.split("/").some((part) => part.startsWith(".") || part === "node_modules" || part === "target");
  return {
    ...real,
    ipc: {
      ...real.ipc,
      artifactList: async () => [],
      artifactTrack: track,
      artifactOpen: track,
      artifactForget: async (path: string) => {
        backend.forgotten.push(path);
        backend.versions.delete(path);
        backend.added.delete(path);
      },
      artifactScan: async (root: string, folders: string[], since: number, deep: boolean): Promise<ArtifactFound[]> => {
        backend.scans.push({ root, folders, deep });
        return [...backend.files.keys()]
          .filter((path) => /\.html?$/i.test(path) && path.startsWith(`${root}/`))
          .filter((path) => (deep ? !hidden(path.slice(root.length)) : folders.includes(path.slice(0, path.lastIndexOf("/")))))
          .filter((path) => backend.changed.get(path)! >= since || backend.born.get(path)! >= since)
          .map((path) => ({
            path,
            created: backend.born.get(path)!,
            modified: backend.changed.get(path)!,
            inArtifacts: path.startsWith(`${root}/artifacts/`),
          }));
      },
    },
  };
});

import {
  commandFolders, followFileDraft, followToolResults, followTurnEnd, isCommandToolLabel,
} from "@thock/chat/features/chat/artifact-panel/follow-edits";
import { handleEngineEvents, type ChatEngineEvent, type EngineEventDeps } from "@thock/chat/features/chat/store/engine-events";
import { useChatStore } from "@thock/chat/features/chat/store";
import { DRAFT_TAIL, useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";

const KEY = "claude/s1";
const WS = "/casco";
const TEMPLATE = `${WS}/src/index.html`;
const PAGE = `${WS}/casco.html`;
const HOUR = 60 * 60 * 1000;

const user: Message = { seq: 0, role: "user", text: "make the helmet", ts: null };
const row = (text: string, path?: string): Message => ({ seq: 1, role: "tool", text, path, ts: null });
/** A file on the fake disk: born now unless it already was (or `born` says). */
const write = (path: string, text: string, born?: number) => {
  backend.files.set(path, text);
  backend.changed.set(path, Date.now());
  backend.born.set(path, born ?? backend.born.get(path) ?? Date.now());
};
/** Resolves once every queued follow-up has run. */
const flush = () => followTurnEnd("claude/none");
/** Tool rows of the turn so far, the last of them just settled. */
const settled = async (rows: Message[], key = KEY) => {
  followToolResults(key, [{ text: rows.at(-1)!.text, result: "ok" }], [user, ...rows], WS);
  await flush();
};
const state = () => useArtifacts.getState();
const open = () => state().openByKey[KEY];

beforeEach(async () => {
  // Ends what a previous test left running.
  await followTurnEnd(KEY);
  for (const map of [backend.files, backend.born, backend.changed, backend.versions, backend.added, backend.sessions]) map.clear();
  backend.forgotten.length = 0;
  backend.scans.length = 0;
  useArtifacts.setState({ items: {}, openByKey: {}, reloads: {}, running: {}, drafts: {}, declined: {} });
});

describe("the casco: a template written by the AI, then built by a command", () => {
  it("shows the code as it is written, then moves to the built page and drops the template", async () => {
    // The Write call opens: the turn starts, nothing is shown yet.
    followToolResults(KEY, [{ text: "Write" }], [user, row("Write", "src/index.html")], WS);
    followFileDraft(KEY, { path: "src/index.html", text: "<!doctype html><script>/*BUN" }, WS);
    followFileDraft(KEY, { path: "src/index.html", text: "DLE*/</script>" }, WS);
    expect(open()).toBe(TEMPLATE);
    expect(state().drafts[KEY].text).toBe("<!doctype html><script>/*BUNDLE*/</script>");
    expect(state().items[TEMPLATE]).toBeUndefined();

    // Written: listed, shown as a template waiting for its build.
    write(TEMPLATE, "<!doctype html><script>/*BUNDLE*/</script>");
    const rows = [row("Write", "src/index.html")];
    await settled(rows);
    expect(open()).toBe(TEMPLATE);
    expect(state().drafts[KEY]).toBeUndefined();
    expect(state().items[TEMPLATE].placeholder).toBe(true);

    // `node build.mjs` makes casco.html in the conversation's root.
    write(PAGE, "<!doctype html><title>Casco</title><script>/* three.js, 658 KB */</script>");
    rows.push(row("Bash"));
    await settled(rows);
    expect(backend.scans).toEqual([{
      root: WS,
      folders: [WS, `${WS}/artifacts`, `${WS}/dist`, `${WS}/build`, `${WS}/out`, `${WS}/src`],
      deep: false,
    }]);
    expect(open()).toBe(PAGE);
    expect(state().items[PAGE].placeholder).toBe(false);
    // The template leaves the list with its versions; its file stays.
    expect(backend.forgotten).toEqual([TEMPLATE]);
    expect(state().items[TEMPLATE]).toBeUndefined();
    expect(backend.files.has(TEMPLATE)).toBe(true);

    // The end of the turn looks once through the whole folder and does not
    // take the template back.
    await followTurnEnd(KEY, WS);
    expect(backend.scans.at(-1)).toMatchObject({ root: WS, deep: true });
    expect(open()).toBe(PAGE);
    expect(state().items[TEMPLATE]).toBeUndefined();
    expect(Object.keys(state().items)).toEqual([PAGE]);
  });

  it("finds the built page at the end of the turn when the command ran elsewhere", async () => {
    write(TEMPLATE, "<script>/*BUNDLE*/</script>");
    const rows = [row("Write", TEMPLATE)];
    await settled(rows);
    // Built by a sub-task, in a folder no quick look covers.
    write(`${WS}/site/public/casco.html`, "<p>built</p>");
    await followTurnEnd(KEY, WS);
    expect(open()).toBe(`${WS}/site/public/casco.html`);
    expect(backend.forgotten).toEqual([TEMPLATE]);
  });

  it("a later turn that rebuilds the page makes a new version, and nothing comes back", async () => {
    write(TEMPLATE, "<script>/*BUNDLE*/</script>");
    await settled([row("Write", TEMPLATE)]);
    write(PAGE, "<p>v1</p>");
    await settled([row("Write", TEMPLATE), row("Bash")]);
    await followTurnEnd(KEY, WS);
    state().close(KEY);

    // Next message: the AI edits the template and builds again.
    write(TEMPLATE, "<script>/*BUNDLE*/ red</script>");
    await settled([row("Edit", TEMPLATE)]);
    write(PAGE, "<p>v2</p>");
    await settled([row("Edit", TEMPLATE), row("Bash")]);
    await followTurnEnd(KEY, WS);
    expect(state().items[PAGE].versions).toHaveLength(2);
    expect(state().items[TEMPLATE]).toBeUndefined();
    // The user closed it: a change does not reopen it.
    expect(open()).toBeUndefined();
  });
});

describe("which pages made by commands count", () => {
  it("a plain vite build opens nothing", async () => {
    write(`${WS}/src/main.tsx`, "export {}");
    write(`${WS}/index.html`, "<div id=root></div>", Date.now() - HOUR);
    const rows = [row("Edit", `${WS}/src/main.tsx`), row("Bash")];
    await settled(rows.slice(0, 1));
    write(`${WS}/dist/index.html`, "<div id=root></div><script src=/assets/a.js></script>");
    await settled(rows);
    await followTurnEnd(KEY, WS);
    expect(open()).toBeUndefined();
    expect(state().items).toEqual({});
  });

  it("a page a command makes in artifacts/ opens, an older one changed there does not", async () => {
    write(`${WS}/artifacts/old.html`, "<p>old</p>", Date.now() - HOUR);
    const rows = [row("Bash")];
    await settled(rows);
    expect(open()).toBeUndefined();
    write(`${WS}/artifacts/chart.html`, "<p>chart</p>");
    await settled(rows);
    expect(open()).toBe(`${WS}/artifacts/chart.html`);
    expect(state().items[`${WS}/artifacts/old.html`]).toBeUndefined();
  });

  it("a page already in the list gets a version when a command changes it", async () => {
    write(PAGE, "<p>v1</p>", Date.now() - HOUR);
    await state().track(KEY, PAGE, WS);
    write(PAGE, "<p>v2</p>");
    await settled([row("Bash")]);
    expect(state().items[PAGE].versions).toHaveLength(2);
    // Not a template case: the panel was closed and stays closed.
    expect(open()).toBeUndefined();
  });

  it("a page born earlier in the turn than the one the AI wrote does not take the panel", async () => {
    await settled([row("Bash")]);
    write(`${WS}/report.html`, "<p>report</p>");
    // Made a second before the AI's page was written.
    backend.changed.set(`${WS}/report.html`, Date.now() - 1000);
    write(`${WS}/artifacts/page.html`, "<p>page</p>");
    await settled([row("Bash"), row("Write", `${WS}/artifacts/page.html`)]);
    await followTurnEnd(KEY, WS);
    expect(open()).toBe(`${WS}/artifacts/page.html`);
    // Listed (the turn wrote a page), and the AI's page is no template of it.
    expect(state().items[`${WS}/report.html`]).toBeDefined();
    expect(backend.forgotten).toEqual([]);
  });

  it("a page that existed before the turn is never dropped as a template", async () => {
    write(TEMPLATE, "<script>/*BUNDLE*/</script>", Date.now() - HOUR);
    await state().open(KEY, TEMPLATE, WS);
    backend.added.set(TEMPLATE, Date.now() - HOUR);
    useArtifacts.setState((s) => ({ items: { ...s.items, [TEMPLATE]: { ...s.items[TEMPLATE], createdAt: Date.now() - HOUR } } }));
    write(TEMPLATE, "<script>/*BUNDLE*/ v2</script>");
    await settled([row("Edit", TEMPLATE)]);
    write(PAGE, "<p>built</p>");
    await settled([row("Edit", TEMPLATE), row("Bash")]);
    expect(backend.forgotten).toEqual([]);
    expect(state().items[PAGE]).toBeDefined();
  });

  it("knows the folders to look in and which calls are commands", () => {
    expect(commandFolders("/ws/", [{ path: "/ws/a/b/page.html", creates: true }, { path: "/elsewhere/x.css", creates: false }]))
      .toEqual(["/ws", "/ws/artifacts", "/ws/dist", "/ws/build", "/ws/out", "/ws/a/b", "/ws/a"]);
    expect(["Bash", "bash · npm run build", "exec_command", "shell", "run_shell_command"].every(isCommandToolLabel)).toBe(true);
    expect(["Write", "Read", "Edit", "Grep"].some(isCommandToolLabel)).toBe(false);
  });
});

describe("a page while it is written", () => {
  it("keeps only the end of a long page, cut at a line", () => {
    const line = `${"x".repeat(99)}\n`;
    for (let i = 0; i < 1000; i++) followFileDraft(KEY, { path: `${WS}/big.html`, text: line }, WS);
    const draft = state().drafts[KEY];
    expect(draft.size).toBe(100_000);
    expect(draft.text.length).toBeLessThanOrEqual(DRAFT_TAIL);
    expect(draft.text.startsWith("x")).toBe(true);
    expect(draft.text.length % 100).toBe(0);
  });

  it("shows no code for other files, nor for a page already in the list", async () => {
    followFileDraft(KEY, { path: `${WS}/build.mjs`, text: "x" }, WS);
    expect(open()).toBeUndefined();
    write(PAGE, "<p>v1</p>");
    await state().open(KEY, PAGE, WS);
    followFileDraft(KEY, { path: PAGE, text: "<p>v2" }, WS);
    expect(state().drafts[KEY]).toBeUndefined();
    expect(open()).toBe(PAGE);
  });

  it("a write that never ends gives the panel back to the page it showed", async () => {
    write(PAGE, "<p>v1</p>");
    await state().open(KEY, PAGE, WS);
    followFileDraft(KEY, { path: `${WS}/artifacts/new.html`, text: "<p>half" }, WS);
    expect(open()).toBe(`${WS}/artifacts/new.html`);
    // Stopped: no result, no file.
    await followTurnEnd(KEY, WS);
    expect(state().drafts[KEY]).toBeUndefined();
    expect(open()).toBe(PAGE);
  });

  it("a page closed while it was written is listed but not opened", async () => {
    followFileDraft(KEY, { path: `${WS}/artifacts/new.html`, text: "<p>" }, WS);
    state().close(KEY);
    write(`${WS}/artifacts/new.html`, "<p>done</p>");
    await settled([row("Write", `${WS}/artifacts/new.html`)]);
    expect(open()).toBeUndefined();
    expect(state().items[`${WS}/artifacts/new.html`]).toBeDefined();
  });

  it("arrives as the engine's own file_draft event", () => {
    const deps = {
      set: useChatStore.setState, get: useChatStore.getState,
      drainQueue: () => {}, markUnseenIfBackground: () => {}, upsertSessionMeta: () => {},
    } as unknown as EngineEventDeps;
    let seq = 0;
    const send = (kind: string, data: unknown) =>
      handleEngineEvents([{ runId: "run-draft", sessionId: "s1", engine: "claude", seq: ++seq, kind, data } as ChatEngineEvent], deps);
    send("session", "s1");
    send("file_draft", { path: `${WS}/artifacts/live.html`, text: "<h1>Li", toolCallId: "toolu_1" });
    send("file_draft", { path: `${WS}/artifacts/live.html`, text: "ve</h1>", toolCallId: "toolu_1" });
    expect(open()).toBe(`${WS}/artifacts/live.html`);
    expect(state().drafts[KEY].text).toBe("<h1>Live</h1>");
  });
});
