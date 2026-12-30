import { ipc, type ArtifactFound, type Message } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { resolveFilePath } from "@thock/ipc/fileLinks";
import { parentPath } from "@thock/files/features/files/store";
import { isEditToolLabel } from "../components/agent-task-steps";
import { syncAfterTurn } from "./sync";
import { artifactsOf, isArtifactPage, useArtifacts } from "./store";

/**
 * Follows what a turn writes, from the engine events that already arrive
 * (no file watcher, no timer):
 * - a new HTML page is drawn in its answer from the moment the AI starts
 *   writing it (`file_draft`, from the engine adapter);
 * - a change to a known one becomes a version and reloads it;
 * - other HTML files are left alone: a project's own pages must not show up
 *   every time they are edited;
 * - pages made by commands (a build) are looked for when a command ends,
 *   in a few likely folders, and once in the whole conversation folder when
 *   the turn ends (`artifactScan`). See `adopt` for which of them count.
 */

/** File times and this clock can be a little apart (coarse file systems). */
const CLOCK_SLACK_MS = 2000;

interface Turn {
  /** When the turn was first seen, less the slack: a page born after it is
   *  new in the turn. */
  start: number;
  /** Pages the AI wrote in this turn, with when the write was followed. */
  written: Map<string, number>;
  /** Templates a build replaced in this turn: not taken back. */
  replaced: Set<string>;
}

// One per conversation with a turn running; dropped when the turn ends.
const turns = new Map<string, Turn>();

function turnOf(key: string): Turn {
  let turn = turns.get(key);
  if (!turn) {
    turn = { start: Date.now() - CLOCK_SLACK_MS, written: new Map(), replaced: new Set() };
    turns.set(key, turn);
  }
  return turn;
}

/** A new conversation got its id mid-turn. */
export function moveFollowedTurn(from: string, to: string): void {
  const turn = turns.get(from);
  if (!turn || from === to) return;
  turns.delete(from);
  turns.set(to, turn);
}

/** Shell-like calls: after one, a build may have made a page. */
export function isCommandToolLabel(text: string): boolean {
  const head = text.split("·")[0].trim().toLowerCase().split(/[\s/\\]+/)[0].replace(/-/g, "_");
  return ["bash", "sh", "shell", "terminal", "powershell"].includes(head) ||
    head.includes("command") || head.includes("exec");
}

const slash = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "");
const inside = (path: string, root: string) =>
  slash(path) === slash(root) || slash(path).startsWith(`${slash(root)}/`);

/** Where a command's page is likely to be: the conversation's folder, its
 *  `artifacts/`, the usual build outputs, and the folders the turn wrote to
 *  with the one above each. Only the pages directly inside are looked at. */
export function commandFolders(root: string, edits: Edit[]): string[] {
  const base = root.replace(/[/\\]+$/, "");
  const folders = [base, ...["artifacts", "dist", "build", "out"].map((name) => `${base}/${name}`)];
  for (const { path } of edits) {
    const folder = parentPath(path);
    folders.push(folder, parentPath(folder));
  }
  return [...new Set(folders.filter((folder) => inside(folder, base)))];
}

interface Edit {
  path: string;
  creates: boolean;
}

/** Whether the call writes a whole file, or says it adds one (Codex). */
export function createsFile(label: string, args: unknown): boolean {
  if (/^write/i.test(label.trim())) return true;
  const kind = (args as { kind?: unknown } | null | undefined)?.kind;
  return kind === "add" || (kind as { type?: unknown } | null | undefined)?.type === "add";
}

/** Files edited since the last user message, newest row last. */
export function turnEdits(messages: Message[], workspace: string): Edit[] {
  const edits = new Map<string, Edit>();
  for (let i = messages.length - 1; i >= 0; i--) {
    const { role, text, path, args } = messages[i];
    if (role === "user") break;
    if (role !== "tool" || !path || !isEditToolLabel(text)) continue;
    const resolved = resolveFilePath(path, workspace);
    if (!resolved) continue;
    const creates = createsFile(text, args) || edits.get(resolved)?.creates === true;
    edits.set(resolved, { path: resolved, creates });
  }
  return [...edits.values()].reverse();
}

// One at a time: two reads of the same page must land in order.
let queue: Promise<void> = Promise.resolve();

async function follow(key: string, workspace: string, edits: Edit[], turn: Turn): Promise<void> {
  const store = useArtifacts.getState;
  await store().load();
  for (const { path, creates } of edits) {
    if (!isArtifactPage(path) || turn.replaced.has(path)) continue;
    const known = store().items[path];
    if (known) {
      const before = known.current;
      await store().refresh(path, creates);
      const after = store().items[path];
      if (after && (after.current !== before || !turn.written.has(path))) turn.written.set(path, Date.now());
    } else if (creates) {
      await store().track(key, path, workspace || null, true);
      const item = store().items[path];
      if (item) turn.written.set(item.path, Date.now());
    }
  }
  // A stylesheet or script next to a page changes how it looks.
  const beside = artifactsOf(store(), key).filter(({ path: page }) => {
    const folder = `${parentPath(page)}/`;
    return edits.some(({ path }) => path !== page && path.startsWith(folder) && !isArtifactPage(path));
  });
  if (beside.length > 0) {
    useArtifacts.setState((s) => ({
      reloads: { ...s.reloads, ...Object.fromEntries(beside.map(({ path }) => [path, (s.reloads[path] ?? 0) + 1])) },
    }));
  }
}

const run = (work: () => Promise<void>) => {
  queue = queue.then(work).catch((error) => console.warn("[artifacts]", error));
  return queue;
};

/**
 * Pages a command (or the end of a turn) turned up. One counts when it is
 * already an artifact, or when it was born in this turn and either the turn
 * also wrote a page or it sits in `artifacts/`: a plain `vite build` opens
 * nothing. When it came after a page the AI wrote in this turn, that page was
 * its template: the new one takes its place and the template leaves the list
 * with its versions (its file stays). Only that one counts as the agent's own
 * (`made`); a page a command produced otherwise can hold anything, and its
 * scripts wait for a click.
 */
async function adopt(key: string, workspace: string, found: ArtifactFound[], turn: Turn): Promise<void> {
  const store = useArtifacts.getState;
  await store().load();
  const pages = found
    .filter(({ path }) => isArtifactPage(path) && !turn.replaced.has(path))
    .sort((a, b) => a.modified - b.modified);
  for (const page of pages) {
    const known = store().items[page.path];
    if (turn.written.has(page.path)) {
      // The AI's own page, changed again by a command.
      if (known) await store().refresh(page.path);
      continue;
    }
    const born = page.created !== null && page.created >= turn.start;
    if (!known && !(born && (turn.written.size > 0 || page.inArtifacts))) continue;
    const templates = [...turn.written].filter(([path, at]) => {
      const item = store().items[path];
      return at <= page.modified && !turn.replaced.has(path) && item !== undefined && item.createdAt >= turn.start;
    });
    if (templates.length > 0) {
      await store().track(key, page.path, workspace || null, true);
      if (!store().items[page.path]) continue;
      for (const [path] of templates) {
        turn.replaced.add(path);
        await store().forget(path);
      }
    } else if (known) {
      await store().refresh(page.path);
    } else {
      await store().track(key, page.path, workspace || null);
    }
  }
}

async function scan(key: string, workspace: string, turn: Turn, folders: string[], deep: boolean): Promise<void> {
  let found: ArtifactFound[];
  try {
    found = await ipc.artifactScan(workspace, folders, turn.start, deep);
  } catch (error) {
    // Outside the projects, or gone: nothing to look at.
    console.warn("[artifacts] scan", error);
    return;
  }
  await adopt(key, workspace, found, turn);
}

/** A batch of tool rows was added or settled in conversation `key`. */
export function followToolResults(
  key: string,
  tools: ReadonlyArray<{ text: string; result?: unknown }>,
  messages: Message[],
  workspace: string,
): void {
  if (isWeb) return;
  const turn = turnOf(key);
  const settled = tools.filter((tool) => tool.result !== undefined);
  const edited = settled.some((tool) => isEditToolLabel(tool.text));
  const commanded = workspace !== "" && settled.some((tool) => isCommandToolLabel(tool.text));
  if (!edited && !commanded) return;
  const edits = turnEdits(messages, workspace);
  if (edited && edits.length > 0) void run(() => follow(key, workspace, edits, turn));
  if (commanded) void run(() => scan(key, workspace, turn, commandFolders(workspace, edits), false));
}

/** The AI is writing a file: a new page is drawn while it arrives.
 *  `data` is the `file_draft` payload of the engine adapter. */
export function followFileDraft(key: string, data: unknown, workspace: string): void {
  if (isWeb) return;
  const { path, text } = (data ?? {}) as { path?: unknown; text?: unknown };
  if (typeof path !== "string" || typeof text !== "string" || text === "") return;
  const resolved = resolveFilePath(path, workspace);
  if (!resolved || !isArtifactPage(resolved)) return;
  const turn = turnOf(key);
  if (turn.replaced.has(resolved)) return;
  void useArtifacts.getState().load();
  useArtifacts.getState().draft(key, resolved, text);
}

/** Pages of the conversation read again when a turn ends. */
const REREAD = 3;

/** The turn ended: pick up what a shell command or the user changed, look
 *  once through the conversation's folder for pages a command made, and
 *  drop a page that was never written. `workspace` is the conversation's
 *  folder; without it only the conversation's own pages are read again. */
export function followTurnEnd(key: string, workspace = "", completed = false): Promise<void> {
  if (isWeb) return Promise.resolve();
  return run(async () => {
    const turn = turns.get(key);
    turns.delete(key);
    try {
      const store = useArtifacts.getState();
      const { openByKey, drafts } = store;
      const latest = artifactsOf(store, key).slice(0, REREAD).map(({ path }) => path);
      for (const path of new Set([...latest, ...(openByKey[key] ? [openByKey[key]] : [])])) await store.refresh(path);
      // Written, but the write never reported back: the file says so.
      const draft = drafts[key];
      if (draft && useArtifacts.getState().drafts[key]) await store.track(key, draft.path, workspace || null, true);
      if (turn && workspace) await scan(key, workspace, turn, [], true);
      if (completed && turn) {
        for (const path of turn.written.keys()) {
          const page = useArtifacts.getState().items[path];
          if (page && !turn.replaced.has(path)) void syncAfterTurn(page, key);
        }
      }
      useArtifacts.getState().answerInChat(key);
    } finally {
      useArtifacts.getState().endDraft(key);
    }
  });
}
