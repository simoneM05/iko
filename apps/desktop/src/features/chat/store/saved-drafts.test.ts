import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDraftSaver,
  DRAFTS_KEY,
  draftsToSave,
  MAX_DRAFT_CHARS,
  MAX_SAVED_DRAFTS,
  readSavedDrafts,
} from "@thock/chat/features/chat/store/saved-drafts";
import { resetUiPrefsCache, setUiPref } from "@thock/ui/kit/ui-prefs";

const stored = () => JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? "null") as unknown;

describe("drafts kept across a restart", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    resetUiPrefsCache();
  });
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    resetUiPrefsCache();
  });

  it("writes once after the last keystroke and reads the same text back", () => {
    let drafts: Record<string, string> = {};
    const saver = createDraftSaver(() => drafts);
    const type = (next: Record<string, string>) => {
      drafts = next;
      saver.onStoreChange({ drafts });
    };
    type({});
    type({ a: "perch" });
    type({ a: "perché 中文 🙂" });
    expect(stored()).toBeNull();
    vi.runAllTimers();
    expect(readSavedDrafts()).toEqual({ a: "perché 中文 🙂" });
    // Sent: nothing left to keep.
    type({ a: "" });
    vi.runAllTimers();
    expect(stored()).toBeNull();
  });

  it("does not lose the last words when the window closes before the write", () => {
    const drafts = { a: "last words" };
    const saver = createDraftSaver(() => drafts);
    saver.onStoreChange({ drafts });
    saver.flush();
    expect(stored()).toEqual({ a: "last words" });
  });

  it("deletes what is stored when the preference is turned off, and stays off", () => {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify({ a: "kept" }));
    const saver = createDraftSaver(() => ({ a: "kept" }));
    setUiPref("keepDrafts", false);
    saver.onPrefChange();
    vi.runAllTimers();
    expect(stored()).toBeNull();
    localStorage.setItem(DRAFTS_KEY, JSON.stringify({ a: "leftover" }));
    expect(readSavedDrafts()).toEqual({});
  });

  it("keeps the newest chats and drops what is too long instead of cutting it", () => {
    const many = Object.fromEntries(Array.from({ length: MAX_SAVED_DRAFTS + 5 }, (_, i) => [`k${i}`, `${i}`]));
    const kept = draftsToSave(many);
    expect(Object.keys(kept)).toHaveLength(MAX_SAVED_DRAFTS);
    expect(kept.k0).toBeUndefined();
    expect(kept[`k${MAX_SAVED_DRAFTS + 4}`]).toBeDefined();
    expect(draftsToSave({ big: "x".repeat(MAX_DRAFT_CHARS + 1), blank: "  ", ok: "yes" })).toEqual({ ok: "yes" });
  });

  it("ignores a damaged store", () => {
    for (const raw of ["not json", "[1]", '"text"']) {
      localStorage.setItem(DRAFTS_KEY, raw);
      expect(readSavedDrafts()).toEqual({});
    }
    localStorage.setItem(DRAFTS_KEY, JSON.stringify({ a: 1, b: "ok", c: "" }));
    expect(readSavedDrafts()).toEqual({ b: "ok" });
  });
});
