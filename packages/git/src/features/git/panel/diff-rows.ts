import { markChangedWords, type AnnotatedLine } from "../diff-lines";

/** Changed lines past which a file is not read until asked. */
export const LARGE_LINES = 1000;

export type DiffRow =
  | { kind: "line"; line: AnnotatedLine }
  /** Unchanged lines a diff leaves out: `count` from these numbers on. `patch`
   *  is the one they are in; `stuck`: they could not be opened. */
  | { kind: "gap"; patch: number; oldFrom: number; newFrom: number; count: number; stuck?: boolean }
  /** Which half of a file staged in part comes next. */
  | { kind: "label"; label: "staged" | "unstaged" }
  /** The backend stopped here: the file is too large. */
  | { kind: "cut" };

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** The rows of one patch. The size in each hunk's header says where it ends,
 *  so nothing outside a hunk is ever taken for a line of the file. */
export function patchRows(patch: string, index = 0): DiffRow[] {
  const rows: DiffRow[] = [];
  let hunk: AnnotatedLine[] = [];
  let [oldNo, newNo, oldLeft, newLeft] = [1, 1, 0, 0];
  const close = () => {
    markChangedWords(hunk);
    hunk = [];
  };
  for (const text of patch.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      const line: AnnotatedLine = { text, oldNo: null, newNo: null };
      if (text.startsWith("+")) line.newNo = newNo++;
      else if (text.startsWith("-")) line.oldNo = oldNo++;
      else if (text.startsWith(" ") || text === "") [line.oldNo, line.newNo] = [oldNo++, newNo++];
      else if (text.startsWith("\\")) continue;
      else {
        rows.push({ kind: "cut" });
        [oldLeft, newLeft] = [0, 0];
        continue;
      }
      if (line.oldNo !== null) oldLeft--;
      if (line.newNo !== null) newLeft--;
      hunk.push(line);
      rows.push({ kind: "line", line });
      continue;
    }
    close();
    const header = HUNK.exec(text);
    if (header) {
      const size = (part: string | undefined) => (part === undefined ? 1 : Number(part));
      [oldLeft, newLeft] = [size(header[2]), size(header[4])];
      // An empty side names the line before it.
      const [oldFrom, newFrom] = [Number(header[1]) + (oldLeft === 0 ? 1 : 0), Number(header[3]) + (newLeft === 0 ? 1 : 0)];
      if (oldFrom > oldNo) rows.push({ kind: "gap", patch: index, oldFrom: oldNo, newFrom: newNo, count: oldFrom - oldNo });
      [oldNo, newNo] = [oldFrom, newFrom];
    } else if (text.startsWith("diff --git")) [oldNo, newNo] = [1, 1];
    else if (text.startsWith("[... diff truncated")) rows.push({ kind: "cut" });
  }
  close();
  return rows;
}

/** The rows of a file; one staged in part shows both halves, each named. */
export function fileRows(patches: string[]): DiffRow[] {
  if (patches.length < 2) return patches.flatMap((patch) => patchRows(patch));
  return patches.flatMap((patch, index): DiffRow[] => {
    const rows = patchRows(patch, index);
    return rows.length > 0 ? [{ kind: "label", label: index === 0 ? "staged" : "unstaged" }, ...rows] : [];
  });
}

/** Puts the lines of the gap at `at` in its place, from the same patch read
 *  with the whole file. A file that changed since does not fit: the gap says
 *  so and stays closed. */
export function openGap(rows: DiffRow[], at: number, whole: string): DiffRow[] {
  const gap = rows[at];
  if (gap?.kind !== "gap") return rows;
  const inside = patchRows(whole).filter(
    (row): row is Extract<DiffRow, { kind: "line" }> =>
      row.kind === "line" && row.line.newNo !== null && row.line.oldNo !== null
      && row.line.oldNo >= gap.oldFrom && row.line.oldNo < gap.oldFrom + gap.count,
  );
  const fits = inside.length === gap.count && inside[0]?.line.newNo === gap.newFrom;
  return [...rows.slice(0, at), ...(fits ? inside : [{ ...gap, stuck: true }]), ...rows.slice(at + 1)];
}

/** The lines among `rows` as they go to an agent: numbers of the new file, or
 *  of the old one when all of them are gone. */
export function linesOf(rows: DiffRow[]): { from: number; to: number; text: string } | null {
  const lines = rows.flatMap((row) => (row.kind === "line" ? [row.line] : []));
  const kept = lines.flatMap((line) => line.newNo ?? []);
  const numbers = kept.length > 0 ? kept : lines.flatMap((line) => line.oldNo ?? []);
  if (numbers.length === 0) return null;
  return { from: Math.min(...numbers), to: Math.max(...numbers), text: lines.map((line) => line.text).join("\n") };
}
