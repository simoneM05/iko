import { useCallback, useEffect, useRef, useState } from "react";
import { ipc } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { safeRandomUUID } from "@thock/ipc/id";
import type { ChangedFile } from "../changed-files";
import { hunksOf } from "../diff-lines";
import { worktreeSource } from "../diff-source";
import { IMAGE_FILE_RE } from "../DiffView";
import { draftOf } from "./commit-drafts";
import { LARGE_LINES } from "./diff-rows";

/** What goes to the model at most, in characters: all of it, and per file. */
const MAX_MATERIAL = 60_000;
const MAX_FILE = 6_000;
const MAX_NAMES = 300;
const MAX_TITLES = 10;

/** The recent titles and the changes the commit takes, within a fixed size.
 *  Images and huge files are only named. */
export async function commitMaterial(repoPath: string, files: ChangedFile[], titles: string[], stale: () => boolean): Promise<string> {
  let text = "";
  const recent = titles.filter(Boolean).slice(0, MAX_TITLES);
  if (recent.length > 0) text += `Recent commits:\n${recent.map((title) => `- ${title}`).join("\n")}\n\n`;
  text += `Files:\n${files.slice(0, MAX_NAMES).map((f) => `${f.untracked ? "added" : f.status} ${f.path} +${f.additions ?? 0} -${f.deletions ?? 0}`).join("\n")}\n`;
  if (files.length > MAX_NAMES) text += `and ${files.length - MAX_NAMES} more\n`;
  for (const file of files) {
    if (stale() || text.length >= MAX_MATERIAL) break;
    if (IMAGE_FILE_RE.test(file.path) || (file.additions ?? 0) + (file.deletions ?? 0) > LARGE_LINES) continue;
    const patches = await worktreeSource(repoPath, file).patches();
    const hunks = patches.flatMap(hunksOf).join("\n");
    if (hunks) text += `\n=== ${file.path}\n${hunks.slice(0, Math.min(MAX_FILE, MAX_MATERIAL - text.length))}\n`;
  }
  return text;
}

/** Has the message written by the model, only on a click. It never takes the
 *  place of words of the user. */
export function useMessageWriter({ repoPath, files, titles, draft, setDraft }: {
  repoPath: string;
  files: ChangedFile[];
  titles: string[];
  draft: string;
  setDraft: (text: string) => void;
}) {
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [written, setWritten] = useState<string | null>(null);
  const running = useRef<string | null>(null);

  const stop = useCallback(() => {
    const id = running.current;
    if (id === null) return;
    running.current = null;
    setWriting(false);
    void ipc.contextSummaryCancel(id).catch(() => undefined);
  }, []);
  useEffect(() => stop, [stop]);

  const canWrite = files.length > 0 && (draft.trim() === "" || draft === written);
  const write = async () => {
    if (!canWrite || running.current !== null) return;
    const id = safeRandomUUID();
    running.current = id;
    setWriting(true);
    setError(null);
    const stale = () => running.current !== id;
    try {
      const material = await commitMaterial(repoPath, files, titles, stale);
      if (stale()) return;
      const text = (await ipc.commitMessage(material, id)).trim();
      if (stale()) return;
      // Something was typed meanwhile: that stays.
      if (text && draftOf(repoPath) === draft) {
        setDraft(text);
        setWritten(text);
      }
    } catch (err) {
      if (!stale()) setError(errorText(err));
    } finally {
      if (!stale()) {
        running.current = null;
        setWriting(false);
      }
    }
  };
  return { writing, canWrite, write, stop, error, clearError: useCallback(() => setError(null), []) };
}
