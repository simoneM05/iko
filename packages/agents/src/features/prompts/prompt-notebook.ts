/**
 * The prompts being written in Settings › Prompt, saved on their own.
 *
 * What always holds:
 * - the text on screen is the draft; nothing that comes back from the disk
 *   replaces a field the user changed;
 * - all writes go through one queue, each reads the draft and the file's path
 *   when its turn comes, so an edit never lands in another prompt or under a
 *   name that no longer exists;
 * - a draft leaves this store only when it is on disk, deleted or given up by
 *   the user. Until then a copy is in localStorage, so closing the window in
 *   the middle of a save loses nothing;
 * - a name that cannot be used stops the rename, never the text.
 */
import { create } from "zustand";
import type { CustomPromptEntry, PromptScope } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { readStoredJson, writeStored } from "@thock/ipc/storage";
import { createPrompt, deletePrompt, movePrompt, updatePrompt, usePromptStore, type PromptUpdates } from "./prompt-store";

export interface PromptFields {
  name: string;
  description: string;
  argumentHint: string;
  content: string;
}

export type PromptProblem =
  /** No name yet: the rest of a prompt that has a file is saved anyway. */
  | { kind: "noName" }
  | { kind: "taken" }
  | { kind: "badName" }
  /** The file disappeared: trying again writes it anew. */
  | { kind: "gone" }
  /** The file and the draft changed in the same place: nothing is written
   *  until the user picks one. */
  | { kind: "changed" }
  | { kind: "failed"; text: string };

export interface PromptDoc {
  /** Stays the same through renames and moves. */
  id: string;
  /** Project the commands run for; a global prompt works from any. */
  root: string;
  scope: PromptScope;
  /** null: not on disk yet. */
  path: string | null;
  saved: PromptFields | null;
  draft: PromptFields;
  busy: boolean;
  problem: PromptProblem | null;
}

export const SAVE_AFTER_MS = 700;
const JOURNAL_KEY = "thock.promptDrafts:v1";
const EMPTY: PromptFields = { name: "", description: "", argumentHint: "", content: "" };
const FIELDS = ["name", "description", "argumentHint", "content"] as const;

/** The name as the file gets it: what is typed after `!` has no spaces. */
export const promptFileName = (name: string) => name.trim().replace(/\s+/g, "-");
const oneLine = (text: string) => text.trim().replace(/\s+/g, " ");
/** A field as it is stored, to compare a draft with the file. */
const stored = (field: keyof PromptFields, value: string) =>
  field === "name" ? promptFileName(value) : field === "content" ? value : oneLine(value);
const same = (field: keyof PromptFields, a: string, b: string) => stored(field, a) === stored(field, b);

const fieldsOf = (entry: CustomPromptEntry): PromptFields => ({
  name: entry.name,
  description: entry.description ?? "",
  argumentHint: entry.argumentHint ?? "",
  content: entry.content,
});

export const isUnsaved = ({ saved, draft }: PromptDoc) =>
  FIELDS.some((field) => !same(field, draft[field], (saved ?? EMPTY)[field]));

export const usePromptNotebook = create<{ docs: Record<string, PromptDoc> }>()(() => ({ docs: {} }));

const docOf = (id: string): PromptDoc | undefined => usePromptNotebook.getState().docs[id];
const patchDoc = (id: string, patch: Partial<PromptDoc>) =>
  usePromptNotebook.setState(({ docs }) => (docs[id] ? { docs: { ...docs, [id]: { ...docs[id], ...patch } } } : {}));
const dropDoc = (id: string) =>
  usePromptNotebook.setState(({ docs }) => {
    const { [id]: _gone, ...rest } = docs;
    return { docs: rest };
  });

let lastId = 0;
const newId = () => `prompt-${++lastId}`;
const timers = new Map<string, number>();
/** Ids no page shows any more: they go as soon as they are safe. */
const left = new Set<string>();
/** Drafts from a window that was closed: compared with the file before they
 *  are written. */
const recovered = new Set<string>();

let queue: Promise<unknown> = Promise.resolve();
function enqueue(work: () => Promise<void>): Promise<void> {
  const run = queue.then(work);
  queue = run.catch(() => undefined);
  return run;
}

function stopTimer(id: string) {
  window.clearTimeout(timers.get(id));
  timers.delete(id);
}

function schedule(id: string) {
  stopTimer(id);
  timers.set(id, window.setTimeout(() => void flushPrompt(id), SAVE_AFTER_MS));
}

function problemOf(error: unknown): PromptProblem {
  const text = errorText(error);
  if (/already exists/i.test(text)) return { kind: "taken" };
  if (/prompt not found|invalid prompt path/i.test(text)) return { kind: "gone" };
  if (/prompt name/i.test(text)) return { kind: "badName" };
  return { kind: "failed", text };
}

/** Another prompt in the same place already has this name. */
function twin(doc: PromptDoc, name: string): CustomPromptEntry | undefined {
  const entries = usePromptStore.getState().byRoot[doc.root]?.entries ?? [];
  return entries.find((entry) => entry.scope === doc.scope && entry.name === name && entry.path !== doc.path);
}

/** Take what the backend answered as the saved version. */
function landed(id: string, entry: CustomPromptEntry, problem: PromptProblem | null = null) {
  patchDoc(id, { path: entry.path, scope: entry.scope, saved: fieldsOf(entry), problem });
}

/** First write of a new prompt. `leaving`: there will be no other chance to
 *  ask for a name, so a missing or taken one gets a number. */
async function createFile(doc: PromptDoc, leaving: boolean, untitled: string) {
  const { draft, root, scope, id } = doc;
  const wanted = promptFileName(draft.name);
  if (!wanted && !leaving) return patchDoc(id, { problem: { kind: "noName" } });
  const base = wanted || untitled;
  const created = (entry: CustomPromptEntry) => {
    landed(id, entry);
    // The name it was given here is now the page's, unless one was typed since.
    const now = docOf(id);
    if (now && now.draft.name === draft.name) patchDoc(id, { draft: { ...now.draft, name: entry.name } });
  };
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? base : `${base}-${n}`;
    try {
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- the next name is tried only if this one is taken
      const entry = await createPrompt(root, scope, {
        name,
        description: oneLine(draft.description),
        argumentHint: oneLine(draft.argumentHint),
        content: draft.content,
      });
      return created(entry);
    } catch (error) {
      const problem = problemOf(error);
      const existing = problem.kind === "taken" ? twin(doc, name) : undefined;
      // The write had arrived, only its answer was lost (window closed).
      if (existing && existing.content === draft.content) return created(existing);
      if (problem.kind !== "taken" || !leaving || n >= 99) return patchDoc(id, { problem });
    }
  }
}

async function updateFile(doc: PromptDoc, path: string, saved: PromptFields) {
  const { draft, root, id } = doc;
  const text: PromptUpdates = {};
  if (!same("description", draft.description, saved.description)) text.description = oneLine(draft.description);
  if (!same("argumentHint", draft.argumentHint, saved.argumentHint)) text.argumentHint = oneLine(draft.argumentHint);
  if (draft.content !== saved.content) text.content = draft.content;
  const name = promptFileName(draft.name);
  const renamed = name !== "" && !same("name", name, saved.name);
  const nameless: PromptProblem | null = name === "" ? { kind: "noName" } : null;
  if (!renamed && Object.keys(text).length === 0) return patchDoc(id, { problem: nameless });
  try {
    landed(id, await updatePrompt(root, path, renamed ? { ...text, name } : text), nameless);
  } catch (error) {
    const problem = problemOf(error);
    if (problem.kind === "gone") return patchDoc(id, { path: null, saved: null, problem });
    if (!renamed || Object.keys(text).length === 0) return patchDoc(id, { problem });
    // It may be only the name: the text is saved under the old one.
    try {
      landed(id, await updatePrompt(root, path, text), problem);
    } catch (second) {
      patchDoc(id, { problem: problemOf(second) });
    }
  }
}

async function save(id: string, leaving: boolean, untitled: string) {
  const found = docOf(id);
  if (!found || found.problem?.kind === "changed" || recovered.has(id)) return;
  // Left with the name wiped: the file keeps the one it has.
  if (leaving && found.saved && !promptFileName(found.draft.name)) {
    patchDoc(id, { draft: { ...found.draft, name: found.saved.name } });
  }
  const doc = docOf(id)!;
  if (!isUnsaved(doc)) return patchDoc(id, { problem: null });
  patchDoc(id, { busy: true });
  try {
    if (doc.path === null || doc.saved === null) await createFile(doc, leaving, untitled);
    else await updateFile(doc, doc.path, doc.saved);
  } finally {
    patchDoc(id, { busy: false });
  }
}

/** A prompt nobody looks at stays only while it has something unsaved. */
function sweep(id: string) {
  const doc = docOf(id);
  if (doc && left.has(id) && !doc.busy && !isUnsaved(doc)) {
    left.delete(id);
    dropDoc(id);
  }
}

// ---- what the page calls

/** Open a listed prompt; the same one again gives the same document. */
export function openPrompt(root: string, entry: CustomPromptEntry): string {
  const known = Object.values(usePromptNotebook.getState().docs).find((doc) => doc.path === entry.path);
  const id = known?.id ?? newId();
  left.delete(id);
  if (!known) {
    const fields = fieldsOf(entry);
    const doc: PromptDoc = { id, root, scope: entry.scope, path: entry.path, saved: fields, draft: fields, busy: false, problem: null };
    usePromptNotebook.setState(({ docs }) => ({ docs: { ...docs, [id]: doc } }));
  }
  return id;
}

/** Look again at a document that is already here (one with an unsaved edit). */
export const reopenPrompt = (id: string) => void left.delete(id);

/** An empty page; its file is written once there is something to write. */
export function newPrompt(root: string, scope: PromptScope): string {
  const id = newId();
  usePromptNotebook.setState(({ docs }) => ({
    docs: { ...docs, [id]: { id, root, scope, path: null, saved: null, draft: EMPTY, busy: false, problem: null } },
  }));
  return id;
}

export function editPrompt(id: string, patch: Partial<PromptFields>) {
  const doc = docOf(id);
  if (!doc) return;
  const draft = { ...doc.draft, ...patch };
  // What was wrong with the name is asked again when the name changes.
  const answered = patch.name !== undefined && ["noName", "taken", "badName"].includes(doc.problem?.kind ?? "");
  patchDoc(id, { draft, ...(answered && { problem: null }) });
  schedule(id);
}

/** Save now; also "try again". */
export function flushPrompt(id: string, options: { leaving?: boolean; untitled?: string } = {}): Promise<void> {
  stopTimer(id);
  if (!options.leaving) recovered.delete(id);
  return enqueue(async () => {
    await save(id, options.leaving ?? false, options.untitled ?? "prompt");
    sweep(id);
  });
}

/** The page shows something else: save, and forget it once it is safe. */
export function leavePrompt(id: string, untitled: string): Promise<void> {
  const doc = docOf(id);
  if (!doc) return Promise.resolve();
  if (doc.path === null && !doc.busy && !isUnsaved(doc)) {
    stopTimer(id);
    dropDoc(id);
    return Promise.resolve();
  }
  left.add(id);
  return flushPrompt(id, { leaving: true, untitled });
}

/** The file and the draft both changed: keep the draft. */
export function keepMine(id: string): Promise<void> {
  patchDoc(id, { problem: null });
  return flushPrompt(id);
}

/** Give up the unsaved edits. A prompt that never had a file goes away. */
export function discardEdits(id: string) {
  stopTimer(id);
  recovered.delete(id);
  const doc = docOf(id);
  if (!doc) return;
  if (doc.saved === null) dropDoc(id);
  else patchDoc(id, { draft: doc.saved, problem: null });
}

/** Resolves to whether the prompt is gone. */
export async function removePrompt(id: string): Promise<boolean> {
  stopTimer(id);
  await enqueue(async () => {
    const doc = docOf(id);
    if (!doc) return;
    stopTimer(id);
    if (doc.path !== null) {
      patchDoc(id, { busy: true });
      try {
        await deletePrompt(doc.root, doc.path);
      } catch (error) {
        patchDoc(id, { busy: false, problem: { kind: "failed", text: errorText(error) } });
        if (isUnsaved(docOf(id)!)) schedule(id);
        return;
      }
    }
    dropDoc(id);
  });
  return docOf(id) === undefined;
}

/** Between "every project" and one project. Unsaved edits go first. */
export function relocatePrompt(id: string, scope: PromptScope, root: string): Promise<void> {
  const doc = docOf(id);
  if (!doc || doc.scope === scope) return Promise.resolve();
  if (doc.path === null && !doc.busy) {
    patchDoc(id, { scope, root, problem: null });
    if (isUnsaved(doc)) schedule(id);
    return Promise.resolve();
  }
  stopTimer(id);
  return enqueue(async () => {
    await save(id, false, "prompt");
    const now = docOf(id);
    if (!now || now.scope === scope || now.problem?.kind === "changed") return;
    if (now.path === null) return patchDoc(id, { scope, root });
    patchDoc(id, { busy: true });
    try {
      const entry = await movePrompt(root, now.path, scope);
      patchDoc(id, { path: entry.path, scope: entry.scope, root, problem: now.problem });
    } catch (error) {
      patchDoc(id, { problem: problemOf(error) });
    } finally {
      patchDoc(id, { busy: false });
    }
  });
}

export function flushAllPrompts() {
  for (const id of [...timers.keys()]) void flushPrompt(id);
}

// ---- what the disk says

/** Bring in a new version of the file, field by field: the user's own changes
 *  stay, and the same field changed on both sides is asked. */
function merge(doc: PromptDoc, saved: PromptFields, entry: CustomPromptEntry) {
  const disk = fieldsOf(entry);
  const draft = { ...doc.draft };
  let clash = false;
  for (const field of FIELDS) {
    if (disk[field] === saved[field]) continue;
    if (same(field, draft[field], saved[field])) draft[field] = disk[field];
    else if (!same(field, draft[field], disk[field])) clash = true;
  }
  patchDoc(doc.id, { saved: disk, draft, problem: clash ? { kind: "changed" } : doc.problem });
}

function reconcile() {
  const { byRoot } = usePromptStore.getState();
  for (const doc of Object.values(usePromptNotebook.getState().docs)) {
    const cache = byRoot[doc.root];
    if (doc.busy || cache?.status !== "ready") continue;
    if (doc.path !== null && doc.saved !== null) {
      const entry = cache.entries.find((item) => item.path === doc.path);
      if (entry) {
        if (FIELDS.some((field) => fieldsOf(entry)[field] !== doc.saved![field])) merge(doc, doc.saved, entry);
      } else if (isUnsaved(doc)) patchDoc(doc.id, { path: null, saved: null, problem: { kind: "gone" } });
      else dropDoc(doc.id);
    }
    // Compared: from here on it is a draft like any other.
    if (recovered.delete(doc.id) && docOf(doc.id)) void flushPrompt(doc.id, { leaving: left.has(doc.id) });
    sweep(doc.id);
  }
}

// ---- the copy that survives the window

type JournalEntry = Pick<PromptDoc, "root" | "scope" | "path" | "saved" | "draft">;

const isFields = (value: unknown): value is PromptFields =>
  typeof value === "object" && value !== null && FIELDS.every((field) => typeof (value as Record<string, unknown>)[field] === "string");

function readJournal(value: unknown): JournalEntry[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter(
    (item): item is JournalEntry =>
      typeof item?.root === "string" &&
      (item.scope === "workspace" || item.scope === "global") &&
      (item.path === null || typeof item.path === "string") &&
      (item.saved === null || isFields(item.saved)) &&
      isFields(item.draft),
  );
}

let journalled = "[]";
function writeJournal() {
  const unsaved = Object.values(usePromptNotebook.getState().docs)
    .filter(isUnsaved)
    .map(({ root, scope, path, saved, draft }): JournalEntry => ({ root, scope, path, saved, draft }));
  const text = JSON.stringify(unsaved);
  if (text === journalled) return;
  journalled = text;
  writeStored(JOURNAL_KEY, text);
}

let started = false;
/** Called when the page opens: from here on drafts are kept safe, and those of
 *  a window closed too early come back. */
export function startNotebook() {
  if (started) return;
  started = true;
  const docs: Record<string, PromptDoc> = {};
  for (const item of readStoredJson(JOURNAL_KEY, readJournal) ?? []) {
    const id = newId();
    docs[id] = { ...item, id, busy: false, problem: null };
    recovered.add(id);
    left.add(id);
  }
  usePromptNotebook.setState({ docs });
  usePromptNotebook.subscribe(writeJournal);
  usePromptStore.subscribe(reconcile);
  window.addEventListener("pagehide", flushAllPrompts);
  for (const root of new Set(Object.values(docs).map((doc) => doc.root))) void usePromptStore.getState().refresh(root);
}
