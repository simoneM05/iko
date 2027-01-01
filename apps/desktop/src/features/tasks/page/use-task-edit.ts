import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tasksIpc, type Task } from "@thock/ipc/tasks";
import { useTasks } from "../store";
import { inputOf, type Plan } from "./groups";

type Field = "text" | "notes";
/** null: nothing written, the stored text shows. */
type Draft = Record<Field, string | null>;

const PAUSE = 600;

/**
 * Title and notes written in place: saved after a pause, on blur, on close and
 * when the page goes away. One save at a time, each on the newest task, so a
 * change of day and a text just written cannot undo each other. A text that
 * could not be saved stays in its field, and the next save tries it again.
 */
export function useTaskEdit(task: Task) {
  const run = useTasks((s) => s.run);
  const [draft, setDraft] = useState<Draft>({ text: null, notes: null });
  const written = useRef<Draft>(draft);
  const unsaved = useRef(new Set<Field>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const known = useRef(task);
  known.current = task;

  const put = useCallback((field: Field, value: string | null) => {
    written.current = { ...written.current, [field]: value };
    setDraft(written.current);
  }, []);

  /** false: it failed, and the store says why. */
  const save = useCallback(
    (change?: (task: Task) => Plan): Promise<boolean> => {
      clearTimeout(timer.current);
      const job = queue.current.then(async () => {
        const stored = useTasks.getState().items?.find((t) => t.id === known.current.id) ?? known.current;
        const sent = [...unsaved.current];
        unsaved.current.clear();
        // A title cannot be empty: the one it had stays.
        const text = (sent.includes("text") && written.current.text?.trim()) || stored.text;
        const notes = sent.includes("notes") ? (written.current.notes ?? "").trimEnd() : stored.notes;
        const when = change?.(stored) ?? stored;
        const same =
          text === stored.text &&
          notes === stored.notes &&
          when.dueDay === stored.dueDay &&
          when.dueTime === stored.dueTime &&
          when.remindBefore === stored.remindBefore;
        if (same) return true;
        const { dueDay, dueTime, remindBefore } = when;
        const input = inputOf(stored, { text, dueDay, dueTime, remindBefore, ...(notes !== stored.notes && { notes }) });
        const saved = await run(() => tasksIpc.update(stored.id, input));
        if (!saved) for (const field of sent) unsaved.current.add(field);
        return saved;
      });
      queue.current = job;
      return job;
    },
    [run],
  );

  const write = useCallback(
    (field: Field, value: string) => {
      put(field, value);
      unsaved.current.add(field);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), PAUSE);
    },
    [put, save],
  );

  /** The field was left: save it, then show what is stored. */
  const leave = useCallback(
    async (field: Field) => {
      if ((await save()) && !unsaved.current.has(field)) put(field, null);
    },
    [put, save],
  );

  const discard = useCallback(() => {
    clearTimeout(timer.current);
    unsaved.current.clear();
  }, []);

  useEffect(() => {
    const flush = () => void save();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [save]);

  return useMemo(
    () => ({ draft, write, leave, save, discard, isUnsaved: () => unsaved.current.size > 0 }),
    [draft, write, leave, save, discard],
  );
}
