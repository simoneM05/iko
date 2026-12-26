import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBotStore } from "@thock/agents/features/bots/bot-store";
import type { BotConfig } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";

/** Debounce before an edit is written to disk (typing feels instant, the
 *  file is not rewritten per keystroke). */
const AUTOSAVE_MS = 600;

export type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: number }
  | { kind: "error"; message: string };

/** Edits that could not be written, kept for when the agent is opened again. */
const unsaved = new Map<string, BotConfig>();

/** Every editable field the backend accepts. Sent as a whole patch: the
 *  backend validates the full shape anyway, and a partial patch would need a
 *  per-field dirty map that adds nothing here. An empty name or handle is
 *  refused by the backend, so it is left out: it must not stop the rest. */
const draftPatch = (bot: BotConfig) => ({
  name: bot.name.trim() ? bot.name : undefined,
  slug: bot.slug.trim() ? bot.slug : undefined,
  title: bot.title ?? "",
  description: bot.description ?? "",
  avatar: bot.avatar,
  soul: bot.soul,
  instructions: bot.instructions,
  capabilities: bot.capabilities,
  runtime: bot.runtime,
  memory: bot.memory,
  pinned: bot.pinned,
  hidden: bot.hidden,
});

/**
 * One agent being edited, saved on its own. The card and the full view share
 * one draft: two of them would write over each other. The fields render the
 * draft, not the store, or a refresh would fight the caret. Writes go one at a
 * time and in order; leaving flushes early.
 */
export function useBotDraft(bot: BotConfig, onLost: (bot: BotConfig, message: string) => void) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<BotConfig>(() => unsaved.get(bot.id) ?? bot);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const draftRef = useRef(draft);
  const timer = useRef<number | undefined>(undefined);
  /** The draft as last handed to the backend: while it is the same object
   *  there is nothing to write. */
  const written = useRef(unsaved.has(bot.id) ? bot : draft);
  const tail = useRef<Promise<void>>(Promise.resolve());
  const mounted = useRef(true);
  const lost = useRef(onLost);
  useEffect(() => { lost.current = onLost; });

  const put = useCallback((next: BotConfig) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  const flush = useCallback((): Promise<void> => {
    window.clearTimeout(timer.current);
    tail.current = tail.current.then(async () => {
      const sent = draftRef.current;
      if (sent === written.current) return;
      const before = written.current;
      written.current = sent;
      if (mounted.current) setSave({ kind: "saving" });
      let message: string;
      try {
        const updated = await useBotStore.getState().update(sent.id, draftPatch(sent));
        if (updated) {
          unsaved.delete(sent.id);
          // The backend may have changed what it was given (a handle already
          // taken, an emoji with no glyph). Only what was not edited since.
          const now = draftRef.current;
          const adopted = {
            ...now,
            slug: now.slug === sent.slug ? updated.slug : now.slug,
            avatar: now.avatar === sent.avatar ? updated.avatar : now.avatar,
            updatedAt: updated.updatedAt,
          };
          if (now === sent) written.current = adopted;
          put(adopted);
          if (mounted.current && now === sent) setSave({ kind: "saved", at: Date.now() });
          return;
        }
        message = t("settings.botSaveMissing");
      } catch (error) {
        message = errorText(error);
      }
      written.current = before;
      unsaved.set(sent.id, draftRef.current);
      if (mounted.current) setSave({ kind: "error", message });
      else lost.current(sent, message);
    });
    return tail.current;
  }, [put, t]);

  const edit = useCallback((patch: Partial<BotConfig>) => {
    put({ ...draftRef.current, ...patch });
    setSave({ kind: "saving" });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS);
  }, [flush, put]);

  /** The agent is going away: nothing more to write. */
  const forget = useCallback(() => {
    window.clearTimeout(timer.current);
    unsaved.delete(draftRef.current.id);
    written.current = draftRef.current;
  }, []);

  useEffect(() => {
    mounted.current = true;
    const flushNow = () => void flush();
    window.addEventListener("pagehide", flushNow);
    return () => {
      mounted.current = false;
      window.removeEventListener("pagehide", flushNow);
      flushNow();
    };
  }, [flush]);

  return { draft, save, edit, flush, forget };
}

export type BotDraft = ReturnType<typeof useBotDraft>;
