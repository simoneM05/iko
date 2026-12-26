import type { Artifact, Message } from "@thock/ipc";
import { resolveFilePath } from "@thock/ipc/fileLinks";
import { isEditToolLabel } from "../components/agent-task-steps";
import { mentionToken } from "../attachment-refs";
import { questionText } from "../components/conversation-text";

/** A version of a page, with the request that asked for it. */
export interface PageVersion {
  n: number;
  at: number;
  /** Null when that part of the conversation is not loaded. */
  request: string | null;
}

export interface PlacedPage {
  path: string;
  /** The user message whose answer holds it; null = the end of what is loaded. */
  turn: number | null;
  /** The page itself, in the last answer that changed it. Earlier answers
   *  keep a card with the version they made. */
  live: boolean;
  /** Which version a card stands for. */
  version: number | null;
}

export interface Pages {
  placed: PlacedPage[];
  versions: Record<string, PageVersion[]>;
}

const timeOf = (ts: string | null | undefined) => {
  if (!ts) return NaN;
  return /^\d+$/.test(ts) ? Number(ts) : Date.parse(ts);
};

const NONE: Pages = { placed: [], versions: {} };

/**
 * Which answer holds which page. A version belongs to the last question asked
 * before it was made; engines that write no times fall back to the last
 * answer that edited the file. `extra` are pages to show even if nothing
 * loaded made them: one being written (or waiting for a permission), and one
 * the user opened.
 */
export function placePages(messages: readonly Message[], items: readonly Artifact[], workspace: string, extra: { writing?: string; opened?: string } = {}): Pages {
  if (items.length === 0 && !extra.writing) return NONE;
  const questions = messages.filter((message) => message.role === "user");
  const asked = questions.map((message) => ({ seq: message.seq, at: timeOf(message.ts), message }));
  const turnAt = (at: number) => {
    let found: (typeof asked)[number] | null = null;
    // The clock of an engine can be a moment ahead of the files.
    for (const turn of asked) if (turn.at <= at + 1000) found = turn;
    return found;
  };
  const lastEdit = (path: string) => {
    let turn: number | null = null;
    let found: number | null = null;
    for (const message of messages) {
      if (message.role === "user") turn = message.seq;
      else if (message.role === "tool" && message.path && isEditToolLabel(message.text) && resolveFilePath(message.path, workspace) === path) found = turn;
    }
    return found;
  };

  const placed: PlacedPage[] = [];
  const versions: Record<string, PageVersion[]> = {};
  for (const item of items) {
    const mention = mentionToken(item.path);
    versions[item.path] = item.versions.map(({ n, at }) => {
      const turn = turnAt(at);
      return { n, at, request: turn && (questionText(turn.message).replace(mention, "").trim().replace(/\s+/g, " ") || null) };
    });
    const turns = new Map<number, number>();
    for (const { n, at } of item.versions) {
      const turn = turnAt(at);
      if (turn) turns.set(turn.seq, n);
    }
    const last = turns.size > 0 ? [...turns.keys()].at(-1)! : lastEdit(item.path);
    for (const [turn, version] of turns) if (turn !== last) placed.push({ path: item.path, turn, live: false, version });
    if (last !== null || item.path === extra.opened) placed.push({ path: item.path, turn: last, live: true, version: null });
  }
  if (extra.writing && !versions[extra.writing]) {
    placed.push({ path: extra.writing, turn: asked.at(-1)?.seq ?? null, live: true, version: null });
  }
  return { placed, versions };
}
