import type { Message } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { resolveFilePath } from "@thock/ipc/fileLinks";
import { parentPath } from "@thock/files/features/files/store";
import { isEditToolLabel } from "../components/agent-task-steps";
import { isArtifactPage, savedSession, useArtifacts } from "./store";

/**
 * Follows what a turn writes, from the engine events that already arrive
 * (no file watcher, no timer):
 * - a new HTML page becomes an artifact and opens beside its conversation;
 * - a change to a known one becomes a version and reloads the preview;
 * - other HTML files are left alone: a project's own pages must not open a
 *   panel every time they are edited.
 */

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

/** The last page a conversation made, for those from before it was followed. */
export function lastCreatedPage(messages: Message[], workspace: string): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const { role, text, path, args } = messages[i];
    if (role !== "tool" || !path || !isEditToolLabel(text) || !createsFile(text, args)) continue;
    const resolved = resolveFilePath(path, workspace);
    if (resolved && isArtifactPage(resolved)) return resolved;
  }
  return null;
}

// One at a time: two reads of the same page must land in order.
let queue: Promise<void> = Promise.resolve();

async function follow(key: string, workspace: string, edits: Edit[]): Promise<void> {
  const store = useArtifacts.getState;
  await store().load();
  for (const { path, creates } of edits) {
    if (!isArtifactPage(path)) continue;
    if (store().items[path]) await store().refresh(path);
    else if (creates) await store().open(key, path, workspace || null, true);
  }
  // A stylesheet or script next to the open page changes how it looks.
  const open = store().openByKey[key];
  const folder = open && `${parentPath(open)}/`;
  if (folder && edits.some(({ path }) => path !== open && path.startsWith(folder) && !isArtifactPage(path))) {
    useArtifacts.setState((s) => ({ reloads: { ...s.reloads, [open]: (s.reloads[open] ?? 0) + 1 } }));
  }
}

const run = (work: () => Promise<void>) => {
  queue = queue.then(work).catch((error) => console.warn("[artifacts]", error));
  return queue;
};

/** A batch of tool rows was added or settled in conversation `key`. */
export function followToolResults(
  key: string,
  tools: ReadonlyArray<{ text: string; result?: unknown }>,
  messages: Message[],
  workspace: string,
): void {
  if (isWeb || !tools.some((tool) => tool.result !== undefined && isEditToolLabel(tool.text))) return;
  const edits = turnEdits(messages, workspace);
  if (edits.length > 0) void run(() => follow(key, workspace, edits));
}

/** The turn ended: pick up what a shell command or the user changed. */
export function followTurnEnd(key: string): Promise<void> {
  if (isWeb) return Promise.resolve();
  return run(async () => {
    const { openByKey, items, refresh } = useArtifacts.getState();
    const path = openByKey[key];
    if (!path) return;
    const item = items[path];
    await refresh(path);
    // A page opened before the conversation had an id now belongs to it.
    if (item && !item.session && savedSession(key)) {
      await useArtifacts.getState().open(key, path, item.workspace, true);
    }
  });
}
