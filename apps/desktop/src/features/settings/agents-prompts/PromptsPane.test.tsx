/**
 * The prompts page: what is typed on it reaches the file, whatever is pressed
 * next. The ordering and failure cases of the saves themselves are in
 * features/prompts/prompt-notebook.test.ts.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomPromptEntry, PromptScope } from "@thock/ipc";

type Updates = Partial<CustomPromptEntry>;
const disk = vi.hoisted(() => ({ files: [] as unknown[], fail: null as string | null }));
const files = () => disk.files as CustomPromptEntry[];
const at = (scope: PromptScope, root: string, name: string) => `${scope === "global" ? "/home" : root}/.kitsubi/prompts/${name}.md`;

const ipcMock = vi.hoisted(() => ({
  listPrompts: vi.fn(),
  createPrompt: vi.fn(),
  updatePrompt: vi.fn(),
  deletePrompt: vi.fn(),
  movePrompt: vi.fn(),
  promptsDirs: vi.fn(async () => ({ workspace: "/p/.kitsubi/prompts", global: "/home/.kitsubi/prompts" })),
  revealInFileManager: vi.fn(async () => undefined),
}));
vi.mock("@thock/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@thock/ipc")>();
  return { ...actual, ipc: { ...actual.ipc, ...ipcMock } };
});

import "@thock/i18n";
import { usePromptNotebook } from "@thock/agents/features/prompts/prompt-notebook";
import { usePromptStore } from "@thock/agents/features/prompts/prompt-store";
import { useChatStore } from "@thock/chat/features/chat/store";
import { bindWorkbenchSession, workbenchSession } from "@thock/workbench/session";
import { PromptsPane } from "@thock/settings/features/settings/agents-prompts/PromptsPane";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const seed = (name: string, content: string, extra: Partial<CustomPromptEntry> = {}): CustomPromptEntry => {
  const scope = extra.scope ?? "global";
  return { name, content, scope, path: at(scope, "/p", name), ...extra } as CustomPromptEntry;
};

let container: HTMLDivElement;
let root: Root;
const originalChat = useChatStore.getState();

beforeEach(() => {
  localStorage.clear();
  disk.fail = null;
  disk.files = [
    seed("review", "Read the diff.", { description: "Before a commit", argumentHint: "what to look at" }),
    seed("notes", "Write the notes."),
    seed("local", "Only here.", { scope: "workspace" }),
  ];
  for (const mock of Object.values(ipcMock)) mock.mockClear();
  ipcMock.listPrompts.mockImplementation(async () => files().map((entry) => ({ ...entry })));
  ipcMock.createPrompt.mockImplementation(async (project: string, scope: PromptScope, input: { name: string; content: string }) => {
    if (disk.fail) throw disk.fail;
    const entry = { ...input, scope, path: at(scope, project, input.name) } as CustomPromptEntry;
    disk.files = [...files(), entry];
    return entry;
  });
  ipcMock.updatePrompt.mockImplementation(async (_project: string, path: string, updates: Updates) => {
    if (disk.fail) throw disk.fail;
    const old = files().find((entry) => entry.path === path);
    if (!old) throw "Prompt not found.";
    const next = { ...old, ...updates };
    next.path = path.replace(/[^/]+$/, `${next.name}.md`);
    disk.files = files().map((entry) => (entry === old ? next : entry));
    return next;
  });
  ipcMock.deletePrompt.mockImplementation(async (_project: string, path: string) => {
    disk.files = files().filter((entry) => entry.path !== path);
  });
  ipcMock.movePrompt.mockImplementation(async (project: string, path: string, scope: PromptScope) => {
    const old = files().find((entry) => entry.path === path)!;
    const next = { ...old, scope, path: at(scope, project, old.name) };
    disk.files = files().map((entry) => (entry === old ? next : entry));
    return next;
  });
  usePromptNotebook.setState({ docs: {} });
  usePromptStore.setState({ byRoot: {} });
  useChatStore.setState({ workspaces: [{ id: "w", path: "/p", name: "shop" }] as never, active: null, archivedWorkspaces: [] as never });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useChatStore.setState(originalChat, true);
});

const text = () => document.body.textContent ?? "";
const labelled = <T extends HTMLElement>(label: string) => container.querySelector(`[aria-label="${label}"]`) as T;
const title = () => labelled<HTMLInputElement>("Title");
const body = () => labelled<HTMLTextAreaElement>("Text");
const button = (name: string) =>
  [...container.querySelectorAll("button")].find((el) => (el.getAttribute("aria-label") ?? el.textContent?.trim()) === name)!;
const row = (name: string) => [...container.querySelectorAll<HTMLElement>("section button")].find((el) => el.firstElementChild?.textContent === name)!;
const file = (name: string) => files().find((entry) => entry.name === name);

async function render() {
  await act(async () => root.render(<PromptsPane />));
  await act(async () => {});
}
async function click(target: HTMLElement) {
  expect(target).toBeTruthy();
  await act(async () => target.click());
  await act(async () => {});
}
async function type(target: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(target, value);
    target.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("PromptsPane", () => {
  it("lists the global prompts, then the project's, and opens the first", async () => {
    await render();
    expect([...container.querySelectorAll("section")].map((el) => el.getAttribute("aria-label"))).toEqual(["In every project", "Only in shop"]);
    expect(title().value).toBe("review");
    expect(labelled<HTMLInputElement>("What it is for").value).toBe("Before a commit");
    expect(labelled<HTMLInputElement>("What to add after it").value).toBe("what to look at");
    expect(body().value).toBe("Read the diff.");
    expect(text()).toContain("!review");
    // Opening writes nothing.
    expect(ipcMock.updatePrompt).not.toHaveBeenCalled();
  });

  it("saves title, line, argument and text when another prompt is opened", async () => {
    await render();
    await type(title(), "check");
    await type(labelled("What it is for"), "Before a push");
    await type(labelled("What to add after it"), "the files");
    await type(body(), "Read it twice.");
    await click(row("notes"));
    expect(body().value).toBe("Write the notes.");
    await vi.waitFor(() => expect(file("check")).toMatchObject({ description: "Before a push", argumentHint: "the files", content: "Read it twice." }));
    expect(file("review")).toBeUndefined();
    expect(file("notes")?.content).toBe("Write the notes.");
  });

  it("saves when the page is left", async () => {
    await render();
    await type(body(), "Last words.");
    await act(async () => root.render(null));
    await vi.waitFor(() => expect(file("review")?.content).toBe("Last words."));
  });

  it("deletes on the second press only", async () => {
    await render();
    await click(button("Delete"));
    expect(ipcMock.deletePrompt).not.toHaveBeenCalled();
    await click(button("Sure?"));
    await vi.waitFor(() => expect(file("review")).toBeUndefined());
    await vi.waitFor(() => expect(title().value).toBe("notes"));
  });

  it("does not take the page away while its text stops matching the search", async () => {
    await render();
    await type(labelled("Search the texts"), "notes");
    expect(title().value).toBe("notes");
    await type(body(), "Something else.");
    await type(title(), "other");
    expect(title().value).toBe("other");
    expect(body().value).toBe("Something else.");
  });

  it("keeps the text when it cannot be saved, and saves it on retry", async () => {
    await render();
    disk.fail = "disk full";
    await type(body(), "Do not lose me.");
    await click(row("notes"));
    await vi.waitFor(() => expect(row("review").textContent).toContain("Not saved yet"));
    await click(row("review"));
    expect(body().value).toBe("Do not lose me.");
    await vi.waitFor(() => expect(text()).toContain("disk full"));
    disk.fail = null;
    await click(button("Try again"));
    await vi.waitFor(() => expect(file("review")?.content).toBe("Do not lose me."));
    await vi.waitFor(() => expect(text()).not.toContain("disk full"));
  });

  it("writes a new prompt once it has a title", async () => {
    await render();
    await click(button("New prompt"));
    expect(title().value).toBe("");
    await type(title(), "Morning mail");
    await type(body(), "Good morning.");
    await click(row("notes"));
    // The title is what is typed in the chat: no spaces.
    await vi.waitFor(() => expect(file("Morning-mail")).toMatchObject({ content: "Good morning.", scope: "global" }));
    expect(ipcMock.createPrompt).toHaveBeenCalledTimes(1);
  });

  it("moves a prompt into the project with its text", async () => {
    await render();
    await type(body(), "Edited first.");
    await click([...container.querySelectorAll<HTMLElement>("button")].filter((el) => el.textContent === "Only in shop").at(-1)!);
    await vi.waitFor(() => expect(file("review")).toMatchObject({ scope: "workspace", content: "Edited first." }));
  });

  it("puts the text in the chat after what is already written there", async () => {
    const session = workbenchSession();
    const setDraft = vi.fn();
    const active = { workspacePath: "/p", engine: "claude", sessionId: "s" };
    bindWorkbenchSession({
      getState: () => ({ ...session, active, drafts: { "claude/s": "Hello\n" }, setDraft }) as never,
      subscribe: () => () => {},
    });
    await render();
    await click(button("Use in a chat"));
    expect(setDraft.mock.calls).toEqual([["claude/s", "Hello\nRead the diff."]]);
    expect(window.location.hash).toBe("#/");
  });

  it("asks for a project when there is none", async () => {
    useChatStore.setState({ workspaces: [], active: null });
    await render();
    expect(text()).toContain("Open a project to write prompts.");
    expect(ipcMock.listPrompts).not.toHaveBeenCalled();
  });
});
