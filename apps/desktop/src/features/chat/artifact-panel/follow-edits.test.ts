import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Artifact, Message } from "@thock/ipc";

const backend = vi.hoisted(() => ({
  publish: vi.fn(),
  allowed: new Set<string>(),
  files: new Map<string, string>(),
  versions: new Map<string, string[]>(),
  sessions: new Map<string, string | null>(),
  made: new Map<string, boolean>(),
}));
vi.mock("@thock/ipc/platform", async (load) => ({
  ...(await load<typeof import("@thock/ipc/platform")>()),
  isWeb: false,
}));
vi.mock("@thock/ipc", async (load) => {
  const real = await load<typeof import("@thock/ipc")>();
  const view = (path: string): Artifact => {
    const versions = backend.versions.get(path) ?? [];
    return {
      id: "id", ...(path === "/ws/sync.html" && { sync: { version: 1, url: "https://claude.ai/artifact/test" } }),
      path, name: path, title: path, session: backend.sessions.get(path) ?? null, workspace: "/ws",
      createdAt: 1, updatedAt: 1, versions: versions.map((_, i) => ({ n: i + 1, at: 1 })),
      current: versions.indexOf(backend.files.get(path)!) + 1 || null,
      hasScripts: false, made: backend.made.get(path) ?? false, placeholder: false, missing: false, publishedUrl: path === "/ws/sync.html" ? "https://claude.ai/artifact/test" : null,
    };
  };
  return {
    ...real,
    ipc: {
      ...real.ipc,
      artifactList: async () => [],
      artifactScan: async () => [],
      artifactPublish: backend.publish,
      artifactTrack: async (path: string, session: string | null, _workspace: string | null, made?: boolean) => {
        const text = backend.files.get(path);
        if (!path.startsWith("/ws/") && !backend.allowed.has(path)) throw `path is outside the registered workspaces: ${path}`;
        if (text === undefined) throw new Error("not found");
        const versions = backend.versions.get(path) ?? [];
        if (!versions.includes(text)) backend.versions.set(path, [...versions, text]);
        backend.sessions.set(path, backend.sessions.get(path) ?? session);
        backend.made.set(path, made || (backend.made.get(path) ?? false));
        return view(path);
      },
      artifactOpen: async (path: string) => (backend.allowed.add(path), view(path)),
    },
  };
});

import { createsFile, followToolResults, followTurnEnd, turnEdits } from "@thock/chat/features/chat/artifact-panel/follow-edits";
import { registerPendingRunLifecycle, handleEngineEvents, type ChatEngineEvent, type EngineEventDeps } from "@thock/chat/features/chat/store/engine-events";
import { useChatStore } from "@thock/chat/features/chat/store";
import { artifactsOf, useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";

const KEY = "claude/s1";
const row = (text: string, path: string, args?: unknown): Message => ({ seq: 1, role: "tool", text, path, args, ts: null });
const user: Message = { seq: 0, role: "user", text: "hi", ts: null };
const settle = async (rows: Message[], key = KEY) => {
  followToolResults(key, rows.map(({ text }) => ({ text, result: "ok" })), [user, ...rows], "/ws");
  // Queued after it: resolves once the batch has been followed.
  await followTurnEnd("claude/none");
};
/** The pages the conversation shows in its answers. */
const pages = (key = KEY) => artifactsOf(useArtifacts.getState(), key).map(({ path }) => path);
const open = (key = KEY) => useArtifacts.getState().openByKey[key];
const reloads = (path: string) => useArtifacts.getState().reloads[path] ?? 0;

beforeEach(() => {
  backend.publish.mockReset();
  backend.files.clear();
  backend.versions.clear();
  backend.sessions.clear();
  backend.made.clear();
  backend.allowed.clear();
  useArtifacts.setState({ items: {}, openByKey: {}, reloads: {}, running: {}, drafts: {}, unsaved: {}, blocked: {}, inView: {}, reveal: null, asked: {} });
});

describe("following what a turn writes", () => {
  it("lists a new page as the agent's own, without opening it, and reloads it on every change", async () => {
    backend.files.set("/ws/page.html", "a");
    await settle([row("Write", "page.html")]);
    expect(pages()).toEqual(["/ws/page.html"]);
    expect(useArtifacts.getState().items["/ws/page.html"].made).toBe(true);
    // It is drawn in its answer: it fills the conversation only on a click.
    expect(open()).toBeUndefined();
    const before = reloads("/ws/page.html");

    backend.files.set("/ws/page.html", "b");
    await settle([row("Edit", "/ws/page.html")]);
    expect(useArtifacts.getState().items["/ws/page.html"].versions).toHaveLength(2);
    expect(reloads("/ws/page.html")).toBe(before + 1);
  });

  it("does not reopen a page the user closed", async () => {
    backend.files.set("/ws/page.html", "a");
    await settle([row("Write", "/ws/page.html")]);
    useArtifacts.getState().close(KEY);
    backend.files.set("/ws/page.html", "b");
    await settle([row("Write", "/ws/page.html")]);
    expect(open()).toBeUndefined();
    expect(useArtifacts.getState().items["/ws/page.html"].current).toBe(2);
  });

  it("leaves a project's own pages, other files and refused writes alone", async () => {
    backend.files.set("/ws/index.html", "a").set("/ws/notes.md", "a");
    await settle([row("Edit", "/ws/index.html"), row("Write", "/ws/notes.md"), row("Write", "/ws/refused.html")]);
    expect(open()).toBeUndefined();
    expect(useArtifacts.getState().items).toEqual({});
  });

  it("a project's page that is only edited keeps waiting for a click", async () => {
    backend.files.set("/ws/index.html", "a");
    await useArtifacts.getState().track(KEY, "/ws/index.html", "/ws");
    backend.files.set("/ws/index.html", "b");
    await settle([row("Edit", "/ws/index.html")]);
    expect(useArtifacts.getState().items["/ws/index.html"]).toMatchObject({ current: 2, made: false });
  });

  it("shows a page written outside the projects as a request, not as nothing", async () => {
    backend.files.set("/elsewhere/map.html", "a");
    await settle([row("Write", "/elsewhere/map.html")]);
    expect(useArtifacts.getState().blocked[KEY]).toBe("/elsewhere/map.html");
    expect(useArtifacts.getState().items).toEqual({});
    await useArtifacts.getState().allow(KEY, "/ws");
    expect(useArtifacts.getState().blocked[KEY]).toBeUndefined();
    expect(useArtifacts.getState().items["/elsewhere/map.html"]).toBeDefined();
  });

  it("answers in the chat when the message was not about the page that fills it", async () => {
    backend.files.set("/ws/page.html", "a");
    await settle([row("Write", "/ws/page.html")]);
    const { open: grow, ask } = useArtifacts.getState();
    await grow(KEY, "/ws/page.html", "/ws");

    // Asked for a change, and it changed: it stays big.
    ask(KEY);
    backend.files.set("/ws/page.html", "b");
    await settle([row("Edit", "/ws/page.html")]);
    await followTurnEnd(KEY);
    expect(open()).toBe("/ws/page.html");

    // Asked something else: back to its place, and the chat at its end.
    ask(KEY);
    await followTurnEnd(KEY);
    expect(open()).toBeUndefined();
    expect(useArtifacts.getState().reveal).toEqual({ key: KEY, path: null });
  });

  it("a page made big while the reply was running stays big", async () => {
    backend.files.set("/ws/page.html", "a");
    await settle([row("Write", "/ws/page.html")]);
    useArtifacts.getState().ask(KEY);
    await useArtifacts.getState().open(KEY, "/ws/page.html", "/ws");
    await followTurnEnd(KEY);
    expect(open()).toBe("/ws/page.html");
  });

  it("ignores calls that have no result yet", async () => {
    backend.files.set("/ws/page.html", "a");
    followToolResults(KEY, [{ text: "Write" }], [user, row("Write", "/ws/page.html")], "/ws");
    await followTurnEnd("claude/none");
    expect(pages()).toEqual([]);
  });

  it("reloads when a stylesheet next to the page changes, not for one elsewhere", async () => {
    backend.files.set("/ws/site/page.html", "a");
    await settle([row("Write", "/ws/site/page.html")]);
    const before = reloads("/ws/site/page.html");
    await settle([row("Edit", "/ws/other/style.css")]);
    expect(reloads("/ws/site/page.html")).toBe(before);
    await settle([row("Edit", "/ws/site/css/style.css")]);
    expect(reloads("/ws/site/page.html")).toBe(before + 1);
  });

  it("at the end of a turn picks up changes made by commands, and marks a deleted page", async () => {
    backend.files.set("/ws/page.html", "a");
    await settle([row("Write", "/ws/page.html")]);
    const before = reloads("/ws/page.html");
    await followTurnEnd(KEY);
    expect(reloads("/ws/page.html")).toBe(before);
    backend.files.set("/ws/page.html", "by a script");
    await followTurnEnd(KEY);
    expect(reloads("/ws/page.html")).toBe(before + 1);
    backend.files.delete("/ws/page.html");
    await followTurnEnd(KEY);
    expect(useArtifacts.getState().items["/ws/page.html"].missing).toBe(true);
  });

  it("follows a conversation that gets its id, and then belongs to it", async () => {
    backend.files.set("/ws/page.html", "a");
    await useArtifacts.getState().open("new:claude:/ws", "/ws/page.html", "/ws");
    expect(useArtifacts.getState().items["/ws/page.html"].session).toBeNull();
    useArtifacts.getState().moveKey("new:claude:/ws", KEY);
    expect(open()).toBe("/ws/page.html");
    expect(open("new:claude:/ws")).toBeUndefined();
    await followTurnEnd(KEY);
    expect(useArtifacts.getState().items["/ws/page.html"].session).toBe(KEY);
  });

  it("is driven by the engine's own events, from a new conversation to the end of the turn", async () => {
    const deps = {
      set: useChatStore.setState, get: useChatStore.getState,
      drainQueue: () => {}, markUnseenIfBackground: () => {}, upsertSessionMeta: () => {},
    } as unknown as EngineEventDeps;
    const send = (kind: string, data: unknown) =>
      handleEngineEvents([{ runId: "run-a", sessionId: "s1", engine: "claude", seq: 1, kind, data } as ChatEngineEvent], deps);
    backend.files.set("/ws/page.html", "a");
    send("session", "s1");
    send("message", { role: "tool", text: "Write", path: "/ws/page.html", toolCallId: "t1" });
    await followTurnEnd("claude/none");
    expect(pages()).toEqual([]);
    send("message", { role: "tool_result", text: "Write", patch: true, result: "File created", toolCallId: "t1" });
    await followTurnEnd("claude/none");
    expect(pages()).toEqual(["/ws/page.html"]);
    backend.files.set("/ws/page.html", "by a command");
    send("done", {});
    await followTurnEnd("claude/none");
    expect(useArtifacts.getState().items["/ws/page.html"].current).toBe(2);
  });

  it("reads only the current turn and knows which calls create a file", () => {
    const rows = [row("Write", "old.html"), user, row("Write", "a.html"), row("Edit", "a.html"), row("Read", "b.html")];
    expect(turnEdits(rows, "/ws")).toEqual([{ path: "/ws/a.html", creates: true }]);
    expect(createsFile("apply_patch", { kind: "add" })).toBe(true);
    expect(createsFile("apply_patch", { kind: { type: "add" } })).toBe(true);
    expect(createsFile("apply_patch", { kind: { type: "update" } })).toBe(false);
    expect(createsFile("Edit", undefined)).toBe(false);
  });
});

it("updates only the approved page on successful completion, once for the final version", async () => {
  const path = "/ws/sync.html";
  const key = "claude/sync";
  backend.publish.mockResolvedValue({ remembered: true, url: "https://claude.ai/artifact/test" });
  backend.files.set(path, "first");
  await settle([row("Write", path)], key);
  await followTurnEnd(key, "", true);
  expect(backend.publish).not.toHaveBeenCalled();
  backend.files.set(path, "interrupted");
  await settle([row("Edit", path)], key);
  await followTurnEnd(key);
  expect(backend.publish).not.toHaveBeenCalled();
  backend.files.set(path, "final").set("/ws/local.html", "local");
  await settle([row("Edit", path), row("Write", "/ws/local.html")], key);
  expect(backend.publish).not.toHaveBeenCalled();
  await followTurnEnd(key, "", true);
  await vi.waitFor(() => expect(backend.publish).toHaveBeenCalledTimes(1));
  expect(backend.publish).toHaveBeenCalledWith(expect.any(String), path, false, {
    id: "id", session: key, version: 3, destination: "https://claude.ai/artifact/test", confirm: false,
  });
});

it.each(["local", "observer", "interrupted"])("publishing from engine events for a %s turn", async (mode) => {
  const path = "/ws/sync.html";
  const sessionId = "sync-" + mode;
  const key = "claude/" + sessionId;
  const runId = "publish-" + mode;
  const deps = {
    set: useChatStore.setState, get: useChatStore.getState,
    drainQueue: vi.fn(), markUnseenIfBackground: vi.fn(), upsertSessionMeta: vi.fn(),
  } as unknown as EngineEventDeps;
  backend.publish.mockResolvedValue({ remembered: true, url: "https://claude.ai/artifact/test" });
  backend.files.set(path, "first");
  await useArtifacts.getState().track(key, path, "/ws", true);
  if (mode !== "observer") registerPendingRunLifecycle("pending-" + mode, {
    engine: "claude", sessionId, workspacePath: "/ws",
  });
  const send = (kind: string, data: unknown, seq: number) =>
    handleEngineEvents([{ engine: "claude", sessionId, runId, seq, kind, data } as ChatEngineEvent], deps);
  send("message", { role: "tool", text: "Edit", path, toolCallId: runId }, 1);
  backend.files.set(path, "second");
  send("message", { role: "tool_result", text: "Edit", patch: true, result: "ok", toolCallId: runId }, 2);
  if (mode === "interrupted") useChatStore.setState((s) => ({
    bySession: { ...s.bySession, [key]: { ...s.bySession[key], interrupted: true } },
  }));
  send("done", { usage: null }, 3);
  send("done", { usage: null }, 4);
  await followTurnEnd("claude/none");
  expect(useArtifacts.getState().items[path].current).toBe(2);
  expect(backend.publish).toHaveBeenCalledTimes(mode === "local" ? 1 : 0);
});
