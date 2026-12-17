import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Artifact, Message } from "@thock/ipc";

const backend = vi.hoisted(() => ({
  allowed: new Set<string>(),
  files: new Map<string, string>(),
  versions: new Map<string, string[]>(),
  sessions: new Map<string, string | null>(),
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
      path, name: path, title: path, session: backend.sessions.get(path) ?? null, workspace: "/ws",
      createdAt: 1, updatedAt: 1, versions: versions.map((_, i) => ({ n: i + 1, at: 1 })),
      current: versions.indexOf(backend.files.get(path)!) + 1 || null,
      hasScripts: false, placeholder: false, missing: false, publishedUrl: null,
    };
  };
  return {
    ...real,
    ipc: {
      ...real.ipc,
      artifactList: async () => [],
      artifactTrack: async (path: string, session: string | null) => {
        const text = backend.files.get(path);
        if (!path.startsWith("/ws/") && !backend.allowed.has(path)) throw `path is outside the registered workspaces: ${path}`;
        if (text === undefined) throw new Error("not found");
        const versions = backend.versions.get(path) ?? [];
        if (!versions.includes(text)) backend.versions.set(path, [...versions, text]);
        backend.sessions.set(path, backend.sessions.get(path) ?? session);
        return view(path);
      },
      artifactOpen: async (path: string) => (backend.allowed.add(path), view(path)),
    },
  };
});

import { createsFile, lastCreatedPage, followToolResults, followTurnEnd, turnEdits } from "@thock/chat/features/chat/artifact-panel/follow-edits";
import { handleEngineEvents, type ChatEngineEvent, type EngineEventDeps } from "@thock/chat/features/chat/store/engine-events";
import { useChatStore } from "@thock/chat/features/chat/store";
import { useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";

const KEY = "claude/s1";
const row = (text: string, path: string, args?: unknown): Message => ({ seq: 1, role: "tool", text, path, args, ts: null });
const user: Message = { seq: 0, role: "user", text: "hi", ts: null };
const settle = async (rows: Message[], key = KEY) => {
  followToolResults(key, rows.map(({ text }) => ({ text, result: "ok" })), [user, ...rows], "/ws");
  // Queued after it: resolves once the batch has been followed.
  await followTurnEnd("claude/none");
};
const open = (key = KEY) => useArtifacts.getState().openByKey[key];
const reloads = (path: string) => useArtifacts.getState().reloads[path] ?? 0;

beforeEach(() => {
  backend.files.clear();
  backend.versions.clear();
  backend.sessions.clear();
  useArtifacts.setState({ items: {}, openByKey: {}, reloads: {}, running: {}, drafts: {}, declined: {} });
});

describe("following what a turn writes", () => {
  it("opens a new page beside its conversation and reloads it on every change", async () => {
    backend.files.set("/ws/page.html", "a");
    await settle([row("Write", "page.html")]);
    expect(open()).toBe("/ws/page.html");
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

  it("shows a page written outside the projects as a request, not as nothing", async () => {
    backend.files.set("/elsewhere/map.html", "a");
    await settle([row("Write", "/elsewhere/map.html")]);
    expect(open()).toBe("/elsewhere/map.html");
    expect(useArtifacts.getState().items).toEqual({});
    await useArtifacts.getState().open(KEY, "/elsewhere/map.html", "/ws");
    expect(useArtifacts.getState().items["/elsewhere/map.html"]).toBeDefined();
  });

  it("finds the last page of an older conversation", () => {
    const rows = [row("Write", "a.html"), user, row("Edit", "b.html"), row("Write", "c.css"), user];
    expect(lastCreatedPage(rows, "/ws")).toBe("/ws/a.html");
    expect(lastCreatedPage([user], "/ws")).toBeNull();
  });

  it("ignores calls that have no result yet", async () => {
    backend.files.set("/ws/page.html", "a");
    followToolResults(KEY, [{ text: "Write" }], [user, row("Write", "/ws/page.html")], "/ws");
    await followTurnEnd("claude/none");
    expect(open()).toBeUndefined();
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
    expect(open()).toBeUndefined();
    send("message", { role: "tool_result", text: "Write", patch: true, result: "File created", toolCallId: "t1" });
    await followTurnEnd("claude/none");
    expect(open()).toBe("/ws/page.html");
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
