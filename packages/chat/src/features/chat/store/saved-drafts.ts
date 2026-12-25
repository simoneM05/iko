import { readStoredJson, writeStored } from "@thock/ipc/storage";
import { readUiPrefs } from "@thock/ui/kit/ui-prefs";
import type { ChatStore } from "./types";

/**
 * Text written and not sent, kept across a restart (Settings › General › Chat
 * and writing). It stays on this computer, beside the other chat preferences;
 * attachments are not kept. Turning the preference off deletes what is stored.
 */

export const DRAFTS_KEY = "thock.chat.drafts:v1";
/** Chats whose draft is kept, the last ones written; and how much of each: a
 *  draft past it would fill the storage the other preferences share. */
export const MAX_SAVED_DRAFTS = 50;
export const MAX_DRAFT_CHARS = 100_000;
const WRITE_DELAY_MS = 400;

type Drafts = Record<string, string>;

export function readSavedDrafts(): Drafts {
  if (!readUiPrefs().keepDrafts) return {};
  return (
    readStoredJson<Drafts>(DRAFTS_KEY, (value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return null;
      return Object.fromEntries(
        Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== ""),
      );
    }) ?? {}
  );
}

/** What is worth writing: no empty text, the newest chats, nothing oversized
 *  (kept whole or not at all: half a text would read as the whole of it). */
export function draftsToSave(drafts: Drafts): Drafts {
  const kept = Object.entries(drafts).filter(([, text]) => text.trim() !== "" && text.length <= MAX_DRAFT_CHARS);
  return Object.fromEntries(kept.slice(-MAX_SAVED_DRAFTS));
}

/** Store and preference listener that writes shortly after the last change. */
export function createDraftSaver(read: () => Drafts) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seen: Drafts | undefined;
  const flush = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    const keep = readUiPrefs().keepDrafts;
    const next = keep ? draftsToSave(read()) : {};
    if (Object.keys(next).length > 0) writeStored(DRAFTS_KEY, JSON.stringify(next));
    else localStorage.removeItem(DRAFTS_KEY);
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(flush, WRITE_DELAY_MS);
  };
  let kept = readUiPrefs().keepDrafts;
  return {
    onStoreChange: (state: Pick<ChatStore, "drafts">) => {
      if (state.drafts === seen) return;
      const first = seen === undefined;
      seen = state.drafts;
      // The first look is what was just read back.
      if (!first || Object.keys(state.drafts).length > 0) schedule();
    },
    onPrefChange: () => {
      const keep = readUiPrefs().keepDrafts;
      if (keep === kept) return;
      kept = keep;
      schedule();
    },
    /** The window is closing: do not lose the last words. */
    flush,
  };
}
