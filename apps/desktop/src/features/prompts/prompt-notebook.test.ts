/**
 * Autosave of the prompts: a small fake disk with the backend's own rules, and
 * writes that can be held, refused or lost, to check order and failures.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomPromptEntry, PromptScope } from "@thock/ipc";

type Updates = Partial<Pick<CustomPromptEntry, "name" | "description" | "argumentHint" | "content">>;

const disk = vi.hoisted(() => ({
  files: new Map<string, unknown>(),
  calls: [] as string[],
  /** Runs before each write; may wait or throw. */
  before: null as null | ((op: string) => Promise<void> | void),
  /** Runs before each list answers, with the list already read. */
  beforeList: null as null | (() => Promise<void> | void),
}));

const files = () => disk.files as Map<string, CustomPromptEntry>;
const dirOf = (scope: PromptScope, root: string) => (scope === "global" ? "/home/.kitsubi/prompts" : `${root}/.kitsubi/prompts`);
const nameError = (name: string) => (/[\\/]/.test(name) ? "Prompt name cannot include path separators." : null);

const ipcMock = vi.hoisted(() => ({
  listPrompts: vi.fn(),
  createPrompt: vi.fn(),
  updatePrompt: vi.fn(),
  deletePrompt: vi.fn(),
  movePrompt: vi.fn(),
}));
vi.mock("@thock/ipc", () => ({ ipc: ipcMock }));

function put(old: string | null, entry: CustomPromptEntry) {
  if (old !== entry.path && files().has(entry.path)) throw "Prompt with that name already exists.";
  if (old) files().delete(old);
  files().set(entry.path, entry);
  return { ...entry };
}
const write = async <T,>(op: string, work: () => T): Promise<T> => {
  disk.calls.push(op);
  await disk.before?.(op);
  return work();
};

ipcMock.listPrompts.mockImplementation(async (root: string) => {
  const all = [...files().values()].filter((entry) => entry.scope === "global" || entry.path.startsWith(`${root}/`)).map((entry) => ({ ...entry }));
  await disk.beforeList?.();
  return all;
});
ipcMock.createPrompt.mockImplementation((root: string, scope: PromptScope, input: Updates & { name: string; content: string }) =>
  write(`create ${input.name}`, () => {
    const bad = nameError(input.name);
    if (bad) throw bad;
    const path = `${dirOf(scope, root)}/${input.name}.md`;
    if (files().has(path)) throw "Prompt already exists.";
    return put(null, { name: input.name, path, scope, content: input.content, description: input.description || undefined, argumentHint: input.argumentHint || undefined });
  }));
ipcMock.updatePrompt.mockImplementation((_root: string, path: string, updates: Updates) =>
  write(`update ${path.split("/").pop()} ${Object.keys(updates).sort().join("+")}`, () => {
    const old = files().get(path);
    if (!old) throw "Prompt not found.";
    const bad = updates.name ? nameError(updates.name) : null;
    if (bad) throw bad;
    const next = { ...old, ...updates };
    return put(path, { ...next, path: path.replace(/[^/]+$/, `${next.name}.md`) });
  }));
ipcMock.deletePrompt.mockImplementation((_root: string, path: string) => write(`delete ${path.split("/").pop()}`, () => files().delete(path)));
ipcMock.movePrompt.mockImplementation((root: string, path: string, scope: PromptScope) =>
  write(`move ${path.split("/").pop()} ${scope}`, () => {
    const old = files().get(path);
    if (!old) throw "Prompt not found.";
    return put(path, { ...old, scope, path: `${dirOf(scope, root)}/${old.name}.md` });
  }));

const ROOT = "/p";
const seed = (name: string, content: string, extra: Partial<CustomPromptEntry> = {}): CustomPromptEntry => {
  const scope = extra.scope ?? "global";
  const entry = { name, content, scope, path: `${dirOf(scope, ROOT)}/${name}.md`, ...extra } as CustomPromptEntry;
  files().set(entry.path, entry);
  return entry;
};
const text = (name: string, scope: PromptScope = "global") => files().get(`${dirOf(scope, ROOT)}/${name}.md`)?.content;

type Notebook = typeof import("@thock/agents/features/prompts/prompt-notebook");
type Store = typeof import("@thock/agents/features/prompts/prompt-store");
let book: Notebook;
let store: Store;

/** A window opens: fresh modules, same disk and same localStorage. */
async function openWindow() {
  vi.resetModules();
  store = await import("@thock/agents/features/prompts/prompt-store");
  book = await import("@thock/agents/features/prompts/prompt-notebook");
  book.startNotebook();
  await store.usePromptStore.getState().refresh(ROOT);
}
const entry = (name: string) => store.usePromptStore.getState().byRoot[ROOT].entries.find((item) => item.name === name)!;
const doc = (id: string) => book.usePromptNotebook.getState().docs[id];
const docs = () => Object.values(book.usePromptNotebook.getState().docs);
const settle = () => vi.advanceTimersByTimeAsync(book.SAVE_AFTER_MS + 50);
const journal = () => JSON.parse(localStorage.getItem("thock.promptDrafts:v1") ?? "[]") as unknown[];

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => { open = resolve; });
  return { wait, open };
}

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  files().clear();
  disk.calls = [];
  disk.before = null;
  disk.beforeList = null;
  seed("uno", "Primo", { description: "il primo", argumentHint: "[file]" });
  seed("due", "Secondo");
  await openWindow();
});

describe("saving on its own", () => {
  it("writes once after a pause, and only what changed", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    for (const content of ["P", "Pr", "Pri"]) {
      book.editPrompt(id, { content });
      await vi.advanceTimersByTimeAsync(200);
    }
    expect(disk.calls).toEqual([]);
    await settle();
    expect(disk.calls).toEqual(["update uno.md content"]);
    expect(text("uno")).toBe("Pri");
    expect(entry("uno").description).toBe("il primo");
    expect(book.isUnsaved(doc(id))).toBe(false);
  });

  it("keeps description and argument hint editable, and clears them", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    book.editPrompt(id, { description: "  nuova   riga ", argumentHint: "" });
    await settle();
    expect(entry("uno")).toMatchObject({ description: "nuova riga", argumentHint: "", content: "Primo" });
    // What is typed is not tidied up under the caret.
    expect(doc(id).draft.description).toBe("  nuova   riga ");
  });

  it("does not write a prompt that went back to how it was", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    book.editPrompt(id, { content: "x" });
    book.editPrompt(id, { content: "Primo" });
    await settle();
    expect(disk.calls).toEqual([]);
  });

  it("saves what is typed while a save is running, and never goes back", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    const slow = gate();
    disk.before = () => slow.wait;
    book.editPrompt(id, { content: "A" });
    await settle();
    book.editPrompt(id, { content: "AB" });
    slow.open();
    disk.before = null;
    await vi.advanceTimersByTimeAsync(0);
    expect(doc(id).draft.content).toBe("AB");
    await settle();
    expect(text("uno")).toBe("AB");
    expect(disk.calls).toHaveLength(2);
  });

  it("switching prompt saves the first one, each in its own file", async () => {
    const one = book.openPrompt(ROOT, entry("uno"));
    book.editPrompt(one, { content: "Primo!" });
    void book.leavePrompt(one, "senza-titolo");
    const two = book.openPrompt(ROOT, entry("due"));
    book.editPrompt(two, { content: "Secondo!" });
    void book.leavePrompt(two, "senza-titolo");
    await vi.advanceTimersByTimeAsync(0);
    expect([text("uno"), text("due")]).toEqual(["Primo!", "Secondo!"]);
    // Safe on disk: nothing is kept.
    expect(docs()).toEqual([]);
    expect(journal()).toEqual([]);
  });
});

describe("names", () => {
  it("a rename keeps the text, and the next edit goes to the new file", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    const slow = gate();
    disk.before = () => slow.wait;
    book.editPrompt(id, { name: "rivedi questa modifica" });
    void book.flushPrompt(id);
    await vi.advanceTimersByTimeAsync(0);
    book.editPrompt(id, { content: "Dopo" });
    void book.flushPrompt(id);
    slow.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(disk.calls).toEqual(["update uno.md name", "update rivedi-questa-modifica.md content"]);
    expect(text("uno")).toBeUndefined();
    expect(files().get("/home/.kitsubi/prompts/rivedi-questa-modifica.md")).toMatchObject({ content: "Dopo", description: "il primo" });
  });

  it("a taken name is said, and the text is saved under the old one", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    book.editPrompt(id, { name: "due", content: "Primo cambiato" });
    await settle();
    expect(doc(id).problem).toEqual({ kind: "taken" });
    expect(doc(id).draft.name).toBe("due");
    expect([text("uno"), text("due")]).toEqual(["Primo cambiato", "Secondo"]);
    book.editPrompt(id, { name: "tre" });
    expect(doc(id).problem).toBeNull();
    await settle();
    expect([text("uno"), text("tre")]).toEqual([undefined, "Primo cambiato"]);
  });

  it("an impossible or empty name does not stop the text", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    book.editPrompt(id, { name: "a/b", content: "1" });
    await settle();
    expect(doc(id).problem).toEqual({ kind: "badName" });
    expect(text("uno")).toBe("1");
    book.editPrompt(id, { name: " ", content: "2" });
    await settle();
    expect(doc(id).problem).toEqual({ kind: "noName" });
    expect(text("uno")).toBe("2");
    await book.leavePrompt(id, "senza-titolo");
    expect(docs()).toEqual([]);
    expect(text("uno")).toBe("2");
  });
});

describe("new prompts", () => {
  it("get a file only when there is a title, or a number when left without", async () => {
    seed("senza-titolo", "altro");
    const id = book.newPrompt(ROOT, "global");
    book.editPrompt(id, { content: "Testo" });
    await settle();
    expect(disk.calls).toEqual([]);
    expect(doc(id).problem).toEqual({ kind: "noName" });
    await book.leavePrompt(id, "senza-titolo");
    expect(text("senza-titolo")).toBe("altro");
    expect(text("senza-titolo-2")).toBe("Testo");
    expect(docs()).toEqual([]);
  });

  it("a taken name gets a number when the page is left, and nothing stays pending", async () => {
    seed("due", "altro");
    const id = book.newPrompt(ROOT, "global");
    book.editPrompt(id, { name: "due", content: "mio" });
    await book.leavePrompt(id, "senza-titolo");
    expect(text("due")).toBe("altro");
    expect(text("due-2")).toBe("mio");
    expect(docs()).toEqual([]);
  });

  it("an edit does not rename a file whose name has spaces", async () => {
    const entry = seed("con spazi", "a");
    const id = book.openPrompt(ROOT, entry);
    book.editPrompt(id, { content: "ab" });
    await book.flushPrompt(id);
    expect(text("con spazi")).toBe("ab");
  });

  it("leaves nothing behind when nothing was written", async () => {
    await book.leavePrompt(book.newPrompt(ROOT, "global"), "senza-titolo");
    expect(docs()).toEqual([]);
    expect(disk.calls).toEqual([]);
  });

  it("is created once, however many edits arrive meanwhile", async () => {
    const id = book.newPrompt(ROOT, "workspace");
    const slow = gate();
    disk.before = () => slow.wait;
    book.editPrompt(id, { name: "tre", content: "a" });
    void book.flushPrompt(id);
    book.editPrompt(id, { content: "ab" });
    void book.flushPrompt(id);
    slow.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(disk.calls.filter((call) => call.startsWith("create"))).toHaveLength(1);
    expect(text("tre", "workspace")).toBe("ab");
  });
});

describe("failures", () => {
  it("keep the text after leaving the page, and trying again writes it", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    disk.before = () => { throw "Disco pieno"; };
    book.editPrompt(id, { content: "Importante" });
    await book.leavePrompt(id, "senza-titolo");
    expect(doc(id)).toMatchObject({ busy: false, problem: { kind: "failed", text: "Disco pieno" }, draft: { content: "Importante" } });
    expect(text("uno")).toBe("Primo");
    expect(journal()).toHaveLength(1);
    // Opening the same prompt gives the draft back, not the file.
    expect(book.openPrompt(ROOT, entry("uno"))).toBe(id);
    disk.before = null;
    await book.flushPrompt(id);
    expect(text("uno")).toBe("Importante");
    expect(doc(id).problem).toBeNull();
    expect(journal()).toEqual([]);
  });

  it("one that fails does not hold the others", async () => {
    const one = book.openPrompt(ROOT, entry("uno"));
    const two = book.openPrompt(ROOT, entry("due"));
    disk.before = (op) => { if (op.includes("uno")) throw "no"; };
    book.editPrompt(one, { content: "1" });
    book.editPrompt(two, { content: "2" });
    await settle();
    expect([text("uno"), text("due")]).toEqual(["Primo", "2"]);
    expect(book.isUnsaved(doc(one))).toBe(true);
  });

  it("giving up goes back to the file", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    disk.before = () => { throw "no"; };
    book.editPrompt(id, { content: "x" });
    await settle();
    book.discardEdits(id);
    expect(doc(id)).toMatchObject({ problem: null, draft: { content: "Primo" } });
    await settle();
    expect(disk.calls).toHaveLength(1);
  });

  it("a file deleted elsewhere: the draft stays and can be written again", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    book.editPrompt(id, { content: "Ancora qui" });
    files().delete("/home/.kitsubi/prompts/uno.md");
    await settle();
    expect(doc(id).problem).toEqual({ kind: "gone" });
    await book.flushPrompt(id);
    expect(files().get("/home/.kitsubi/prompts/uno.md")).toMatchObject({ content: "Ancora qui", description: "il primo" });
  });

  it("a refused deletion leaves the prompt and its unsaved text", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    book.editPrompt(id, { content: "Nuovo" });
    disk.before = (op) => { if (op.startsWith("delete")) throw "vietato"; };
    expect(await book.removePrompt(id)).toBe(false);
    expect(doc(id).problem).toEqual({ kind: "failed", text: "vietato" });
    await settle();
    expect(text("uno")).toBe("Nuovo");
  });
});

describe("deleting and moving", () => {
  it("a deletion during a rename removes the renamed file, and nothing brings it back", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    const slow = gate();
    disk.before = () => slow.wait;
    book.editPrompt(id, { name: "tre" });
    void book.flushPrompt(id);
    const removed = book.removePrompt(id);
    book.editPrompt(id, { content: "tardi" });
    slow.open();
    expect(await removed).toBe(true);
    await settle();
    expect([...files().keys()]).toEqual(["/home/.kitsubi/prompts/due.md"]);
  });

  it("moving takes the unsaved text along", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    book.editPrompt(id, { content: "Spostato" });
    await book.relocatePrompt(id, "workspace", ROOT);
    expect(text("uno")).toBeUndefined();
    expect(text("uno", "workspace")).toBe("Spostato");
    book.editPrompt(id, { content: "E dopo" });
    await settle();
    expect(text("uno", "workspace")).toBe("E dopo");
  });

  it("a move onto a taken name changes nothing and says so", async () => {
    seed("uno", "Del progetto", { scope: "workspace" });
    const id = book.openPrompt(ROOT, entry("uno"));
    await book.relocatePrompt(id, doc(id).scope === "global" ? "workspace" : "global", ROOT);
    expect(doc(id).problem).toEqual({ kind: "taken" });
    expect([text("uno"), text("uno", "workspace")]).toEqual(["Primo", "Del progetto"]);
  });
});

describe("the file changes outside", () => {
  it("an untouched page follows the file", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    seed("uno", "Da fuori", { description: "il primo", argumentHint: "[file]" });
    await store.usePromptStore.getState().refresh(ROOT);
    expect(doc(id).draft.content).toBe("Da fuori");
  });

  it("different fields are put together, the same one is asked", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    book.editPrompt(id, { description: "mia" });
    seed("uno", "Da fuori", { description: "il primo", argumentHint: "[file]" });
    await store.usePromptStore.getState().refresh(ROOT);
    expect(doc(id)).toMatchObject({ problem: null, draft: { description: "mia", content: "Da fuori" } });
    await settle();
    expect(entry("uno")).toMatchObject({ description: "mia", content: "Da fuori" });

    book.editPrompt(id, { content: "Mio" });
    seed("uno", "Ancora fuori", { description: "mia", argumentHint: "[file]" });
    await store.usePromptStore.getState().refresh(ROOT);
    expect(doc(id).problem).toEqual({ kind: "changed" });
    await settle();
    expect(text("uno")).toBe("Ancora fuori");
    await book.keepMine(id);
    expect(text("uno")).toBe("Mio");
  });

  it("a list read before a save does not bring the old text back", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    const slow = gate();
    disk.beforeList = () => slow.wait;
    const listing = store.usePromptStore.getState().refresh(ROOT);
    book.editPrompt(id, { content: "Nuovo" });
    await book.flushPrompt(id);
    disk.beforeList = null;
    slow.open();
    await listing;
    expect(entry("uno").content).toBe("Nuovo");
    expect(doc(id)).toMatchObject({ problem: null, draft: { content: "Nuovo" } });
  });
});

describe("closing the window", () => {
  it("in the middle of an edit loses nothing", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    book.editPrompt(id, { content: "Ultime parole" });
    await openWindow();
    await vi.advanceTimersByTimeAsync(0);
    expect(text("uno")).toBe("Ultime parole");
    expect(docs()).toEqual([]);
    expect(journal()).toEqual([]);
  });

  it("a new prompt whose answer was lost is not written twice", async () => {
    const id = book.newPrompt(ROOT, "global");
    disk.before = async () => { await new Promise(() => undefined); };
    book.editPrompt(id, { name: "tre", content: "Testo" });
    await settle();
    seed("tre", "Testo");
    disk.before = null;
    await openWindow();
    await vi.advanceTimersByTimeAsync(0);
    expect([...files().values()].filter((file) => file.content === "Testo")).toHaveLength(1);
    expect(docs()).toEqual([]);
  });

  it("does not write over a file changed in the meantime", async () => {
    const id = book.openPrompt(ROOT, entry("uno"));
    book.editPrompt(id, { content: "Mio" });
    seed("uno", "Di un altro", { description: "il primo", argumentHint: "[file]" });
    await openWindow();
    await vi.advanceTimersByTimeAsync(0);
    expect(text("uno")).toBe("Di un altro");
    expect(docs()[0]).toMatchObject({ problem: { kind: "changed" }, draft: { content: "Mio" } });
  });
});

it("whatever the order of edits, renames, switches and failures, every last text ends up in its own file", async () => {
  // Small repeatable generator: a failing seed can be replayed.
  for (let round = 1; round <= 40; round += 1) {
    let state = round * 7919;
    const pick = (n: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state % n;
    };
    files().clear();
    seed("uno", "uno 0");
    seed("due", "due 0");
    seed("tre", "tre 0");
    disk.before = () => { if (pick(4) === 0) throw "a volte no"; };
    await store.usePromptStore.getState().refresh(ROOT);
    const ids = ["uno", "due", "tre"].map((name) => book.openPrompt(ROOT, entry(name)));
    const last = ["uno 0", "due 0", "tre 0"];
    for (let step = 1; step <= 25; step += 1) {
      const which = pick(3);
      const id = ids[which];
      const action = pick(5);
      if (action <= 1) {
        last[which] = `${which} ${step}`;
        book.editPrompt(id, { content: last[which] });
      } else if (action === 2) book.editPrompt(id, { name: `n${pick(4)}` });
      else if (action === 3) void book.flushPrompt(id);
      else await vi.advanceTimersByTimeAsync(pick(900));
    }
    disk.before = null;
    // Give each a name of its own, then try again whatever failed.
    ids.forEach((id, index) => book.editPrompt(id, { name: `fine-${index}` }));
    await settle();
    await Promise.all(ids.map((id) => book.flushPrompt(id)));
    expect(["fine-0", "fine-1", "fine-2"].map((name) => text(name)), `round ${round}`).toEqual(last);
    expect(files().size, `round ${round}`).toBe(3);
    ids.forEach((id) => void book.leavePrompt(id, "x"));
    await settle();
    expect(docs()).toEqual([]);
  }
});
